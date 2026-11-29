import app from "./app.js";
import { PORT } from "./config/env.js";
import connectDatabase from "./database/mongodb.js";
import mongoose from "mongoose";

const port = Number(PORT);

if (!Number.isInteger(port) || port <= 0 || port > 65535) {
  throw new Error(`Invalid PORT value: ${PORT}`);
}

let server;

const startServer = async () => {
  const isDatabaseConnected = await connectDatabase();

  if (!isDatabaseConnected) {
    console.warn(
      "Starting the server without a database connection. Database-backed routes will not work until MongoDB is reachable.",
    );
  }

  server = app.listen(port, "0.0.0.0", () => {
    console.log(`Server is running on http://0.0.0.0:${port}`);
  });
};

const shutdown = async (signal) => {
  console.log(`${signal} received. Starting graceful shutdown.`);

  if (!server) {
    process.exit(0);
  }

  server.close(async () => {
    try {
      await mongoose.disconnect();
      console.log("HTTP server and database connections closed.");
      process.exit(0);
    } catch (error) {
      console.error("Error during graceful shutdown:", error);
      process.exit(1);
    }
  });

  setTimeout(() => {
    console.error("Forced shutdown after timeout.");
    process.exit(1);
  }, 10000).unref();
};

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

startServer().catch((error) => {
  console.error("Failed to start the server:", error);
  process.exit(1);
});
