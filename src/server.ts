import { app } from "./app.js";
import { config } from "./config.js";

const server = app.listen(config.PORT, () => {
  console.log(`AK KHOSA MALL listening on port ${config.PORT}`);
});

function shutdown(): void {
  server.close(() => process.exit(0));
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
