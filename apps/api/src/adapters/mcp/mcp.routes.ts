import { Readable } from "node:stream";

import {
  type CallToolResult,
  createMcpHandler,
  isInitializeRequest,
  isJsonContentType,
  isJSONRPCNotification,
  isJSONRPCRequest,
  McpServer,
  parseJSONRPCMessage,
  type RequestId,
} from "@modelcontextprotocol/server";
import type {
  FastifyPluginCallback,
  FastifyReply,
  FastifyRequest,
} from "fastify";
import { z } from "zod";

import { mcpMetadataPath, type McpOptions, mcpPath } from "#config/mcp.config";

import {
  admissionFailure,
  type McpAdmit,
  type McpAdmittedActor,
  presentedBearer,
} from "./mcp-authorization.js";
import {
  mcpBootstrapPermission,
  mcpResourceId,
  type McpToolName,
  mcpToolPolicy,
} from "./mcp-resource.js";

const bodyLimit = 32 * 1024;
const transportHeaders = [
  "accept",
  "content-type",
  "mcp-protocol-version",
  "mcp-method",
  "mcp-name",
] as const;
const toolCall = z.object({
  name: z.string(),
  arguments: z.record(z.string(), z.unknown()).optional(),
});

export interface McpTool {
  readonly name: McpToolName;
  readonly description: string;
  readonly inputSchema: z.ZodType<Record<string, unknown>>;
  execute(
    actor: McpAdmittedActor,
    args: Record<string, unknown>,
    request: { readonly deadline: number; readonly signal: AbortSignal },
  ): Promise<CallToolResult>;
}

interface RequestContext {
  readonly deadline: number;
  readonly signal: AbortSignal;
}
interface ToolInvocation {
  readonly tool: McpTool;
  readonly run: () => Promise<CallToolResult>;
}
interface PreparedTool {
  readonly tool: McpTool;
  readonly args: Record<string, unknown>;
}

declare module "fastify" {
  interface FastifyRequest {
    mcpContext: RequestContext;
  }
}

function failure(
  reply: FastifyReply,
  status: number,
  code: number,
  message: string,
  id: RequestId | null = null,
) {
  return reply
    .code(status)
    .send({ jsonrpc: "2.0", id, error: { code, message } });
}

function invalidInput(reply: FastifyReply, id: RequestId | null = null) {
  return failure(reply, 400, -32602, "Invalid MCP request", id);
}

function technicalFailure(
  request: FastifyRequest,
  reply: FastifyReply,
  error: unknown,
  id: RequestId | null = null,
) {
  const code =
    typeof error === "object" && error !== null && "code" in error
      ? error.code
      : undefined;
  const unavailable =
    request.mcpContext?.signal.aborted ||
    performance.now() >= request.mcpContext?.deadline ||
    (typeof code === "string" &&
      /^(08[A-Z0-9]{3}|55P03|57014|57P0[1-5]|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EPIPE)$/u.test(
        code,
      ));
  request.log.error(
    { errorCategory: unavailable ? "mcp.unavailable" : "mcp.internal_error" },
    "MCP request failed",
  );
  return failure(
    reply,
    unavailable ? 503 : 500,
    -32603,
    unavailable ? "Service temporarily unavailable" : "Internal server error",
    id,
  );
}

function bindDeadline(
  request: FastifyRequest,
  reply: FastifyReply,
  budget: number,
) {
  const controller = new AbortController();
  request.mcpContext = {
    deadline: performance.now() + budget,
    signal: controller.signal,
  };
  // IncomingMessage.close also fires after a complete request body.
  // Tie cancellation to the response, which may still be awaiting admission.
  const timer = setTimeout(() => {
    controller.abort();
    if (reply.raw.headersSent) {
      reply.raw.destroy();
    } else {
      reply.header("Connection", "close");
      technicalFailure(request, reply, undefined);
    }
  }, budget).unref();
  reply.raw.once("close", () => {
    clearTimeout(timer);
    if (!reply.raw.writableFinished) {
      controller.abort();
    }
  });
  reply.raw.once("finish", () => clearTimeout(timer));
}

function trustedIngress(request: FastifyRequest, options: McpOptions) {
  const { headers, raw } = request;
  const peer = raw.socket.remoteAddress;
  return (
    headers.host === options.host &&
    (headers.origin === undefined || headers.origin === options.issuer) &&
    ["host", "origin", "x-forwarded-proto"].every(
      (header) => (raw.headersDistinct?.[header]?.length ?? 0) <= 1,
    ) &&
    peer !== undefined &&
    options.isTrustedProxy(peer) &&
    headers["x-forwarded-proto"] === "https"
  );
}

function sdkRequest(request: FastifyRequest, options: McpOptions) {
  const headers = new Headers();
  for (const name of transportHeaders) {
    const value = request.headers[name];
    if (typeof value === "string") {
      headers.set(name, value);
    }
  }
  return new Request(options.resourceUri, {
    method: "POST",
    headers,
    signal: request.mcpContext.signal,
  });
}

function acceptsStreamableHttp(accept: string | undefined) {
  const types = accept
    ?.split(",")
    .map((range) => range.split(";", 1)[0]?.trim());
  return (
    types?.includes("application/json") && types.includes("text/event-stream")
  );
}

function createProtocolServer(
  tools: ReadonlyMap<McpToolName, McpTool>,
  invocation: ToolInvocation | undefined,
) {
  const server = new McpServer({ name: "Architecture Web", version: "1.0.0" });
  for (const tool of tools.values()) {
    const { permission } = mcpToolPolicy[tool.name];
    server.registerTool(
      tool.name,
      {
        description: tool.description,
        inputSchema: tool.inputSchema,
        _meta: { securitySchemes: [{ type: "oauth2", scopes: [permission] }] },
      },
      () => {
        if (invocation?.tool !== tool) {
          throw new Error("Tool invocation has no admission");
        }
        return invocation.run();
      },
    );
  }
  return server;
}

async function serveProtocol(
  request: FastifyRequest,
  reply: FastifyReply,
  options: McpOptions,
  tools: ReadonlyMap<McpToolName, McpTool>,
  invocation: ToolInvocation | undefined,
  id: RequestId | null = null,
) {
  const handler = createMcpHandler(
    () => createProtocolServer(tools, invocation),
    { maxRequestBodySize: bodyLimit, keepAliveMs: 0, onerror: () => undefined },
  );
  const closeHandler = () => void handler.close();
  reply.raw.once("close", closeHandler);
  const response = await handler.fetch(sdkRequest(request, options), {
    parsedBody: request.body,
  });
  if (reply.sent) {
    await response.body?.cancel();
    return reply;
  }
  if (response.status >= 400) {
    await response.body?.cancel();
    return failure(
      reply,
      response.status,
      response.status >= 500 ? -32603 : -32600,
      response.status >= 500 ? "Internal server error" : "Invalid MCP request",
      id,
    );
  }
  const contentType = response.headers.get("content-type");
  if (contentType) {
    reply.type(contentType);
  }
  return reply
    .code(response.status)
    .send(response.body ? Readable.fromWeb(response.body) : undefined);
}

function prepareMessage(body: unknown) {
  try {
    return parseJSONRPCMessage(body);
  } catch {
    return undefined;
  }
}

function prepareTool(
  params: unknown,
  tools: ReadonlyMap<McpToolName, McpTool>,
): PreparedTool | undefined {
  const parsed = toolCall.safeParse(params);
  if (!parsed.success || !Object.hasOwn(mcpToolPolicy, parsed.data.name)) {
    return undefined;
  }
  const tool = tools.get(parsed.data.name as McpToolName);
  const args = tool?.inputSchema.safeParse(parsed.data.arguments ?? {});
  return tool && args?.success ? { tool, args: args.data } : undefined;
}

function createInvocation(
  request: FastifyRequest,
  reply: FastifyReply,
  id: RequestId,
  { tool, args }: PreparedTool,
  { accountId, advisoryPermissionGranted }: McpAdmittedActor,
): ToolInvocation {
  const context = request.mcpContext;
  return {
    tool,
    run: async () => {
      try {
        context.signal.throwIfAborted();
        if (performance.now() >= context.deadline) {
          throw new Error("MCP deadline elapsed");
        }
        return await tool.execute(
          {
            accountId,
            ...(advisoryPermissionGranted !== undefined && {
              advisoryPermissionGranted,
            }),
          },
          args,
          context,
        );
      } catch (error) {
        if (!reply.sent && !reply.raw.headersSent) {
          technicalFailure(request, reply, error, id);
        }
        return {
          isError: true,
          content: [
            { type: "text", text: "The operation could not be completed." },
          ],
        };
      }
    },
  };
}

async function admitRequest(
  request: FastifyRequest,
  reply: FastifyReply,
  options: McpOptions,
  admit: McpAdmit,
  id: RequestId,
  prepared: PreparedTool | undefined,
) {
  const policy = prepared
    ? mcpToolPolicy[prepared.tool.name]
    : { permission: mcpBootstrapPermission };
  const { deadline, signal } = request.mcpContext;
  const authorization = request.raw.headersDistinct?.["authorization"];
  const admission = await admit({
    token:
      authorization && authorization.length > 1
        ? ""
        : presentedBearer(request.headers.authorization),
    resourceId: mcpResourceId,
    deadline,
    ...policy,
  });
  if (reply.sent || signal.aborted) {
    return undefined;
  }
  if (performance.now() >= deadline) {
    technicalFailure(request, reply, undefined, id);
    return undefined;
  }
  if (!admission.success) {
    const { status, challenge } = admissionFailure(
      options.issuer,
      policy.permission,
      admission.error,
    );
    if (challenge) {
      reply.header("WWW-Authenticate", challenge);
    }
    failure(
      reply,
      status,
      -32000,
      status === 401 ? "Authentication required" : "Permission denied",
      id,
    );
    return undefined;
  }
  return admission.value;
}

async function handlePost(
  request: FastifyRequest,
  reply: FastifyReply,
  options: McpOptions,
  admit: McpAdmit,
  tools: ReadonlyMap<McpToolName, McpTool>,
) {
  const message = prepareMessage(request.body);
  if (!message) {
    return invalidInput(reply);
  }
  if (
    isJSONRPCNotification(message) &&
    message.method === "notifications/initialized"
  ) {
    return serveProtocol(request, reply, options, tools, undefined);
  }
  if (!isJSONRPCRequest(message)) {
    return invalidInput(reply);
  }

  const { id, method, params } = message;
  try {
    const isBootstrap =
      isInitializeRequest(message) || method === "server/discover";
    if (!isBootstrap && method !== "tools/call") {
      return ["tools/list", "ping"].includes(method)
        ? await serveProtocol(request, reply, options, tools, undefined, id)
        : failure(reply, 400, -32601, "Unknown MCP method", id);
    }
    const prepared =
      method === "tools/call" ? prepareTool(params, tools) : undefined;
    if (!isBootstrap && !prepared) {
      return invalidInput(reply, id);
    }
    const actor = await admitRequest(
      request,
      reply,
      options,
      admit,
      id,
      prepared,
    );
    if (!actor) {
      return reply;
    }
    const invocation =
      prepared && createInvocation(request, reply, id, prepared, actor);
    return await serveProtocol(request, reply, options, tools, invocation, id);
  } catch (error) {
    return reply.sent || request.mcpContext.signal.aborted
      ? reply
      : technicalFailure(request, reply, error, id);
  }
}

export function buildMcpRoutes(
  options: McpOptions,
  admit: McpAdmit,
  requestBudget: number,
  registeredTools: readonly McpTool[] = [],
): FastifyPluginCallback {
  const tools = new Map(registeredTools.map((tool) => [tool.name, tool]));
  return (app, _opts, done) => {
    app.decorateRequest("mcpContext");
    app.addHook("onRequest", (request, reply, next) => {
      reply.header("Cache-Control", "no-store");
      if (!trustedIngress(request, options)) {
        failure(reply, 403, -32000, "Forbidden");
        return;
      }
      bindDeadline(request, reply, requestBudget);
      next();
    });
    app.setErrorHandler((error, request, reply) => {
      const status =
        error && typeof error === "object" && "statusCode" in error
          ? error.statusCode
          : undefined;
      if (status === 413 || status === 415 || status === 400) {
        return failure(reply, status, -32600, "Invalid MCP request");
      }
      return technicalFailure(request, reply, error);
    });
    const route = {
      config: { cors: false },
      schema: { hide: true },
    };
    app.get(mcpMetadataPath, route, () => ({
      resource: options.resourceUri,
      authorization_servers: [options.issuer],
      scopes_supported: [mcpBootstrapPermission],
      bearer_methods_supported: ["header"],
    }));
    app.post(
      mcpPath,
      {
        ...route,
        bodyLimit,
        onRequest: (request, reply, next) => {
          if (!isJsonContentType(request.headers["content-type"])) {
            failure(reply, 415, -32600, "MCP requires application/json");
            return;
          }
          if (!acceptsStreamableHttp(request.headers.accept)) {
            failure(
              reply,
              406,
              -32600,
              "MCP requires JSON and event-stream support",
            );
            return;
          }
          next();
        },
      },
      (request, reply) => handlePost(request, reply, options, admit, tools),
    );
    app.route({
      ...route,
      method: ["GET", "HEAD", "DELETE", "OPTIONS"],
      url: mcpPath,
      onRequest: (_request, reply) => {
        reply.header("Allow", "POST");
        failure(reply, 405, -32000, "Method not allowed");
      },
      handler: (_request, reply) => reply,
    });
    done();
  };
}
