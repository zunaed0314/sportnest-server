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

const ensureIndexes = async (): Promise<void> => {
  await bookingsCollection.createIndex(
    { facility_id: 1, booking_date: 1, time_slot: 1 },
    {
      name: "unique_active_booking_slot",
      unique: true,
      partialFilterExpression: {
        status: { $in: ["pending", "confirmed"] },
      },
    },
  );
};

let connectionPromise: Promise<MongoClient> | null = null;

export const connectToMongoDB = async (): Promise<MongoClient> => {
  if (!connectionPromise) {
    console.log("Connecting to MongoDB...");

    connectionPromise = client
      .connect()
      .then(async () => {
        await ensureIndexes();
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
