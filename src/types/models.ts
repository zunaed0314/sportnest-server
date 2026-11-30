import type { ObjectId } from "mongodb";

export type BookingStatus =
  | "pending_payment"
  | "pending"
  | "confirmed"
  | "cancelled"
  | "expired";

export type PaymentStatus =
  | "unpaid"
  | "advance_paid"
  | "paid"
  | "failed"
  | "cancelled"
  | "expired";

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
  facility_type?: string;
  owner_email?: string;
  user_email: string;
  user_name?: string;
  booking_date: string;
  time_slot: string;
  hours: number;
  total_price: number;
  advance_amount?: number;
  paid_amount?: number;
  due_amount?: number;
  status: BookingStatus;
  payment_status?: PaymentStatus;
  tran_id?: string;
  val_id?: string;
  bank_tran_id?: string | null;
  card_type?: string | null;
  hold_expires_at?: Date;
  paid_at?: Date;
  created_at: Date;
  updated_at?: Date;
};
