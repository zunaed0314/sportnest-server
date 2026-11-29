import dns from "node:dns";
if (process.env.NODE_ENV !== "production") {
  dns.setServers(["8.8.8.8", "8.8.4.4"]);
}

import type { MongoClient } from "mongodb";
import { connectToMongoDB, facilitiesCollection } from "../config/db";
import {
  createFacilitySchema,
  type CreateFacilityInput,
} from "../schemas/facility.schema";
import type { FacilityDocument } from "../types/models";

const SEED_OWNER_EMAIL = "owner@sportnest.demo";

const SEED_FACILITIES: CreateFacilityInput[] = [
  {
    name: "Dhanmondi Kickoff Arena",
    facility_type: "Football Turf",
    image:
      "https://placehold.co/800x500/0f172a/22c55e.png?text=Dhanmondi+Kickoff+Arena",
    location: "Dhanmondi 27, Dhaka",
    price_per_hour: 2800,
    capacity: 14,
    available_slots: [
      "07:00 - 08:30",
      "16:00 - 17:30",
      "18:00 - 19:30",
      "20:00 - 21:30",
    ],
    description:
      "FIFA-grade 7-a-side artificial football turf with floodlights, shaded dugout seating, and drinking water stations.",
  },
  {
    name: "Mirpur Premier Cricket Nets",
    facility_type: "Cricket Pitch",
    image:
      "https://placehold.co/800x500/0f172a/38bdf8.png?text=Mirpur+Cricket+Nets",
    location: "Mirpur 10, Dhaka",
    price_per_hour: 1800,
    capacity: 12,
    available_slots: [
      "06:30 - 08:00",
      "08:30 - 10:00",
      "15:00 - 16:30",
      "17:00 - 18:30",
    ],
    description:
      "Full-length turf and astro practice pitches equipped with high-visibility netting and optional bowling machine access.",
  },
  {
    name: "Banani Smash Badminton Hall",
    facility_type: "Badminton Court",
    image:
      "https://placehold.co/800x500/0f172a/f59e0b.png?text=Banani+Badminton+Hall",
    location: "Road 11, Banani, Dhaka",
    price_per_hour: 900,
    capacity: 4,
    available_slots: [
      "07:00 - 08:00",
      "08:00 - 09:00",
      "18:00 - 19:00",
      "19:00 - 20:00",
      "20:00 - 21:00",
    ],
    description:
      "Air-conditioned indoor badminton hall with cushioned PVC tournament mats, anti-glare LED lighting, and locker rooms.",
  },
  {
    name: "Uttara Hoops Pro Court",
    facility_type: "Basketball Court",
    image:
      "https://placehold.co/800x500/0f172a/f97316.png?text=Uttara+Hoops+Court",
    location: "Sector 7, Uttara, Dhaka",
    price_per_hour: 1500,
    capacity: 10,
    available_slots: ["07:00 - 08:30", "16:30 - 18:00", "18:30 - 20:00"],
    description:
      "Full-size acrylic outdoor basketball court featuring tempered glass backboards, scoreboard stand, and evening floodlights.",
  },
  {
    name: "Gulshan Clay Tennis Club",
    facility_type: "Tennis Court",
    image:
      "https://placehold.co/800x500/0f172a/ef4444.png?text=Gulshan+Tennis+Club",
    location: "Gulshan 2, Dhaka",
    price_per_hour: 2200,
    capacity: 4,
    available_slots: [
      "06:00 - 07:30",
      "08:00 - 09:30",
      "16:00 - 17:30",
      "18:00 - 19:30",
    ],
    description:
      "Well-maintained red clay singles and doubles court with perimeter windbreaks, ball-boy service on request, and lounge area.",
  },
  {
    name: "Bashundhara Olympic Lap Pool",
    facility_type: "Swimming Pool",
    image:
      "https://placehold.co/800x500/0f172a/06b6d4.png?text=Bashundhara+Lap+Pool",
    location: "Block D, Bashundhara R/A, Dhaka",
    price_per_hour: 1200,
    capacity: 20,
    available_slots: [
      "06:00 - 07:00",
      "07:30 - 08:30",
      "16:00 - 17:00",
      "17:30 - 18:30",
    ],
    description:
      "Temperature-controlled 25-meter lap pool with lane ropes, certified lifeguards on duty, and clean shower facilities.",
  },
  {
    name: "Mohammadpur Multi-Sport Dome",
    facility_type: "Indoor Arena",
    image:
      "https://placehold.co/800x500/0f172a/a855f7.png?text=Mohammadpur+Indoor+Dome",
    location: "Tajmahal Road, Mohammadpur, Dhaka",
    price_per_hour: 3500,
    capacity: 24,
    available_slots: [
      "09:00 - 11:00",
      "14:00 - 16:00",
      "17:00 - 19:00",
      "19:30 - 21:30",
    ],
    description:
      "All-weather enclosed multi-sport dome suited for futsal, handball, and corporate tournaments with spectator bleachers.",
  },
  {
    name: "Motijheel IronCore Fitness Studio",
    facility_type: "Gym & Fitness",
    image:
      "https://placehold.co/800x500/0f172a/eab308.png?text=Motijheel+Fitness+Studio",
    location: "Dilkusha, Motijheel, Dhaka",
    price_per_hour: 600,
    capacity: 15,
    available_slots: [
      "06:00 - 07:30",
      "08:00 - 09:30",
      "17:00 - 18:30",
      "19:00 - 20:30",
    ],
    description:
      "Strength and conditioning studio with squat racks, bumper plates, rowing machines, and open turf warm-up lanes.",
  },
];

const seedFacilities = async (): Promise<void> => {
  let client: MongoClient | null = null;

  try {
    client = await connectToMongoDB();

    let insertedCount = 0;
    let skippedCount = 0;

    for (const rawFacility of SEED_FACILITIES) {
      const validated = createFacilitySchema.parse(rawFacility);
      const now = new Date();

      const document: FacilityDocument = {
        ...validated,
        owner_email: SEED_OWNER_EMAIL,
        booking_count: 0,
        created_at: now,
        updated_at: now,
      };

      const result = await facilitiesCollection.updateOne(
        { name: document.name, owner_email: document.owner_email },
        { $setOnInsert: document },
        { upsert: true },
      );

      if (result.upsertedCount > 0) {
        insertedCount += 1;
      } else {
        skippedCount += 1;
      }
    }

    console.log(
      `Seed complete. Inserted: ${insertedCount}, Skipped (already existed): ${skippedCount}`,
    );
  } finally {
    if (client) {
      await client.close();
      console.log("MongoDB connection closed.");
    }
  }
};

seedFacilities().catch((error: unknown) => {
  console.error("Failed to seed facilities:", error);
  process.exitCode = 1;
});
