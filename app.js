import express from "express";
import mongoose from "mongoose";
import subscriptionRouter from "./routes/subscription.routes.js";
import userRouter from "./routes/user.routes.js";
import authRouter from "./routes/auth.routes.js";
import workflowRouter from "./routes/workflow.routes.js";
import swaggerRouter from "./routes/swagger.routes.js";
import "./models/subscription.model.js";
import "./models/user.model.js";
import errorMiddleware from "./middleware/error.middleware.js";
import cookieParser from "cookie-parser";
import arcjetMiddleware from "./middleware/arcjet.middleware.js";

const app = express();

// Health checks must remain available independently of application dependencies.
app.get("/health", (req, res) => {
  res.status(200).json({
    status: "healthy",
    timestamp: new Date().toISOString(),
  });
});

app.get("/ready", (req, res) => {
  const databaseReady = mongoose.connection.readyState === 1;
  res.status(databaseReady ? 200 : 503).json({
    status: databaseReady ? "ready" : "not_ready",
    database: databaseReady ? "connected" : "disconnected",
    timestamp: new Date().toISOString(),
  });
});

// Request body and cookie parsers
app.use(express.json());
app.use(cookieParser());
app.use(express.urlencoded({ extended: false }));

// Security middleware
app.use(arcjetMiddleware);

// Routes (supporting both singular and plural endpoints)
app.use("/api/v1/subscription", subscriptionRouter);
app.use("/api/v1/subscriptions", subscriptionRouter);
app.use("/api/v1/user", userRouter);
app.use("/api/v1/users", userRouter);
app.use("/api/v1/auth", authRouter);
app.use("/api/v1/workflow", workflowRouter);
// Swagger UI (API documentation)
app.use("/", swaggerRouter);

app.get("/", (req, res) => {
  res.send("welcome to subscription tracker ");
});

// Error handling middleware (must be registered after all routes)
app.use(errorMiddleware);

export default app;
