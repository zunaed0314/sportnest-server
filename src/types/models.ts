import type { ObjectId } from "mongodb";

export type BookingStatus = "pending" | "confirmed" | "cancelled";

export type FacilityDocument = {
  name: string;
  facility_type: string;
  image: string;
  images?: string[];
  amenities?: string[];
  location: string;
  price_per_hour: number;
  capacity: number;
  available_slots: string[];
  description: string;
  owner_email: string;
  booking_count: number;
  created_at: Date;
  updated_at?: Date;
};

export type BookingDocument = {
  facility_id: ObjectId;
  facility_name: string;
  user_email: string;
  booking_date: string;
  time_slot: string;
  hours: number;
  total_price: number;
  status: BookingStatus;
  created_at: Date;
};
