import {
  MongoClient,
  ServerApiVersion,
  type Collection,
  type Db,
} from "mongodb";
import { env } from "./env";
import type { BookingDocument, FacilityDocument } from "../types/models";

const client = new MongoClient(env.MONGODB_URI, {
  serverApi: {
    version: ServerApiVersion.v1,
    strict: true,
    deprecationErrors: true,
  },
});

const db: Db = client.db("sportnest");

export const facilitiesCollection: Collection<FacilityDocument> =
  db.collection<FacilityDocument>("facilities");

export const bookingsCollection: Collection<BookingDocument> =
  db.collection<BookingDocument>("bookings");

let connectionPromise: Promise<MongoClient> | null = null;

export const connectToMongoDB = async (): Promise<MongoClient> => {
  if (!connectionPromise) {
    console.log("Connecting to MongoDB...");

    connectionPromise = client
      .connect()
      .then(() => {
        console.log("MongoDB connected successfully.");
        return client;
      })
      .catch((error: unknown) => {
        connectionPromise = null;
        throw error;
      });
  }

  return connectionPromise;
};
