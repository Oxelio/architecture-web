import { configureFixture } from "./fixture.js";

configureFixture();
await import("#app/scripts/promote-admin-by-id");
