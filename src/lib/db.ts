import mongoose from "mongoose";

type MongooseCache = { conn: typeof mongoose | null; promise: Promise<typeof mongoose> | null };

// Reuse one connection across hot reloads (dev) and warm serverless invocations (Vercel).
const globalForMongoose = globalThis as unknown as { __mongoose?: MongooseCache };
const cache: MongooseCache = globalForMongoose.__mongoose ?? { conn: null, promise: null };
globalForMongoose.__mongoose = cache;

mongoose.set("strictQuery", true);

export async function connectDB(uri = process.env.MONGODB_URI): Promise<typeof mongoose> {
  if (cache.conn) return cache.conn;
  if (!uri) throw new Error("MONGODB_URI is not set");
  if (!databaseName(uri)) {
    // Without a name the driver silently uses "test", which on a shared cluster mixes this app's
    // collections (admins, settings, auditlogs) with other applications' data.
    throw new Error("MONGODB_URI must include a database name, e.g. mongodb+srv://user:pass@cluster.mongodb.net/alc_tracking");
  }
  if (!cache.promise) {
    cache.promise = mongoose
      .connect(uri, {
        bufferCommands: false,
        maxPoolSize: 10,
        serverSelectionTimeoutMS: 10000,
      })
      .catch((err) => {
        cache.promise = null;
        throw err;
      });
  }
  cache.conn = await cache.promise;
  return cache.conn;
}

/** Database name from a mongodb:// or mongodb+srv:// URI, or null when none is given. */
export function databaseName(uri: string): string | null {
  const afterHosts = uri.replace(/^mongodb(\+srv)?:\/\/[^/]*/, "");
  const name = afterHosts.replace(/^\//, "").split("?")[0];
  return name ? decodeURIComponent(name) : null;
}

export async function disconnectDB(): Promise<void> {
  if (cache.conn) {
    await cache.conn.disconnect();
    cache.conn = null;
    cache.promise = null;
  }
}
