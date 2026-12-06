import { Redis } from "@upstash/redis";
import { createClient } from "redis";
import {
  NODE_ENV,
  REDIS_URL,
  UPSTASH_REDIS_REST_URL,
  UPSTASH_REDIS_REST_TOKEN,
} from "./env.js";

let localRedisClient;
let upstashRedisClient;

if (UPSTASH_REDIS_REST_URL && UPSTASH_REDIS_REST_TOKEN) {
  upstashRedisClient = new Redis({
    url: UPSTASH_REDIS_REST_URL,
    token: UPSTASH_REDIS_REST_TOKEN,
  });
} else if (NODE_ENV !== "production" && NODE_ENV !== "test") {
  localRedisClient = createClient({
    url: REDIS_URL || "redis://localhost:6379",
  });

  localRedisClient.on("error", (err) => {
    console.error("Redis Client Error", err.message || err);
  });

  void localRedisClient.connect().catch((err) => {
    console.warn("Redis not available; continuing without cache:", err.message || err);
  });
}

export const cache = {
  async get(key) {
    try {
      const value = upstashRedisClient
        ? await upstashRedisClient.get(key)
        : localRedisClient?.isOpen
          ? await localRedisClient.get(key)
          : null;

      if (value === null || value === undefined) return null;
      return typeof value === "string" ? JSON.parse(value) : value;
    } catch (error) {
      console.warn("Redis GET failed:", error.message || error);
      return null;
    }
  },

  async set(key, value, ttlSeconds = 300) {
    try {
      if (upstashRedisClient) {
        await upstashRedisClient.set(key, JSON.stringify(value), { ex: ttlSeconds });
        return true;
      }

      if (localRedisClient?.isOpen) {
        await localRedisClient.set(key, JSON.stringify(value), { EX: ttlSeconds });
        return true;
      }

      return false;
    } catch (error) {
      console.warn("Redis SET failed:", error.message || error);
      return false;
    }
  },

  async del(...keys) {
    try {
      if (!keys.length) return false;

      if (upstashRedisClient) {
        await upstashRedisClient.del(...keys);
        return true;
      }

      if (localRedisClient?.isOpen) {
        await localRedisClient.del(keys);
        return true;
      }

      return false;
    } catch (error) {
      console.warn("Redis DEL failed:", error.message || error);
      return false;
    }
  },
};

export default upstashRedisClient || localRedisClient;
