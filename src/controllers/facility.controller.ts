import type { NextFunction, Request, Response } from "express";
import { ObjectId, type Filter, type Sort } from "mongodb";
import { facilitiesCollection } from "../config/db";
import type { FacilityDocument } from "../types/models";
import {
  createFacilitySchema,
  facilityQuerySchema,
  updateFacilitySchema,
  type FacilityQueryInput,
} from "../schemas/facility.schema";

const escapeRegex = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const parseObjectId = (
  rawId: string | string[] | undefined,
): ObjectId | null => {
  if (
    typeof rawId !== "string" ||
    !/^[a-fA-F0-9]{24}$/.test(rawId) ||
    !ObjectId.isValid(rawId)
  ) {
    return null;
  }

  return new ObjectId(rawId);
};

const SORT_MAP: Record<FacilityQueryInput["sort"], Sort> = {
  newest: { created_at: -1 },
  price_asc: { price_per_hour: 1 },
  price_desc: { price_per_hour: -1 },
  popular: { booking_count: -1, created_at: -1 },
};

// GET /facilities — Public browse with $regex search, $in types, price range, sort & pagination
export const getFacilities = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const parsed = facilityQuerySchema.safeParse(req.query);

    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: "Invalid query parameters.",
        errors: parsed.error.issues,
      });
      return;
    }

    const { search, facility_type, min_price, max_price, sort, page, limit } =
      parsed.data;

    const filter: Filter<FacilityDocument> = {};

    if (search) {
      const safeRegex = escapeRegex(search);
      filter.$or = [
        { name: { $regex: safeRegex, $options: "i" } },
        { location: { $regex: safeRegex, $options: "i" } },
        { facility_type: { $regex: safeRegex, $options: "i" } },
      ];
    }

    if (facility_type && facility_type.length > 0) {
      filter.facility_type = { $in: facility_type };
    }

    if (min_price !== undefined || max_price !== undefined) {
      const priceCondition: { $gte?: number; $lte?: number } = {};
      if (min_price !== undefined) priceCondition.$gte = min_price;
      if (max_price !== undefined) priceCondition.$lte = max_price;
      filter.price_per_hour = priceCondition;
    }

    const skip = (page - 1) * limit;
    const sortOption = SORT_MAP[sort];

    const [facilities, total] = await Promise.all([
      facilitiesCollection
        .find(filter)
        .sort(sortOption)
        .skip(skip)
        .limit(limit)
        .toArray(),
      facilitiesCollection.countDocuments(filter),
    ]);

    res.status(200).json({
      success: true,
      data: facilities,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error: unknown) {
    next(error);
  }
};

// GET /facilities/my-facilities — Protected admin list owned by the logged-in user
export const getMyFacilities = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({
        success: false,
        message: "Authentication required.",
      });
      return;
    }

    const facilities = await facilitiesCollection
      .find({ owner_email: req.user.email })
      .sort({ created_at: -1 })
      .toArray();

    res.status(200).json({
      success: true,
      data: facilities,
    });
  } catch (error: unknown) {
    next(error);
  }
};

// GET /facilities/:id — Public single facility details
export const getFacilityById = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const objectId = parseObjectId(req.params.id);

    if (!objectId) {
      res.status(400).json({
        success: false,
        message: "Invalid facility ID format.",
      });
      return;
    }

    const facility = await facilitiesCollection.findOne({ _id: objectId });

    if (!facility) {
      res.status(404).json({
        success: false,
        message: "Facility not found.",
      });
      return;
    }

    res.status(200).json({
      success: true,
      data: facility,
    });
  } catch (error: unknown) {
    next(error);
  }
};

// POST /facilities — Admin-only facility creation
export const createFacility = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({
        success: false,
        message: "Authentication required.",
      });
      return;
    }

    const parsed = createFacilitySchema.safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: "Validation failed.",
        errors: parsed.error.issues,
      });
      return;
    }

    const now = new Date();
    const galleryImages =
      parsed.data.images && parsed.data.images.length > 0
        ? Array.from(new Set([parsed.data.image, ...parsed.data.images])).slice(
            0,
            6,
          )
        : [parsed.data.image];

    const newFacility: FacilityDocument = {
      ...parsed.data,
      images: galleryImages,
      amenities: parsed.data.amenities ?? [],
      owner_email: req.user.email,
      booking_count: 0,
      created_at: now,
      updated_at: now,
    };

    const result = await facilitiesCollection.insertOne(newFacility);

    res.status(201).json({
      success: true,
      message: "Facility created successfully.",
      data: {
        _id: result.insertedId,
        ...newFacility,
      },
    });
  } catch (error: unknown) {
    next(error);
  }
};

// PATCH /facilities/:id — Admin-only partial update
export const updateFacility = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({
        success: false,
        message: "Authentication required.",
      });
      return;
    }

    const objectId = parseObjectId(req.params.id);

    if (!objectId) {
      res.status(400).json({
        success: false,
        message: "Invalid facility ID format.",
      });
      return;
    }

    const parsed = updateFacilitySchema.safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: "Validation failed.",
        errors: parsed.error.issues,
      });
      return;
    }

    const existing = await facilitiesCollection.findOne({ _id: objectId });

    if (!existing) {
      res.status(404).json({
        success: false,
        message: "Facility not found.",
      });
      return;
    }

    const isAdmin = req.user.role === "admin";

    if (existing.owner_email !== req.user.email && !isAdmin) {
      res.status(403).json({
        success: false,
        message: "You are not authorized to update this facility.",
      });
      return;
    }

    const updateData: Partial<FacilityDocument> = {
      ...parsed.data,
      updated_at: new Date(),
    };

    if (parsed.data.image !== undefined || parsed.data.images !== undefined) {
      const nextCover = parsed.data.image ?? existing.image;
      const nextGallery = parsed.data.images ?? existing.images ?? [];
      updateData.images = Array.from(
        new Set([nextCover, ...nextGallery]),
      ).slice(0, 6);
    }

    const updateFilter = isAdmin
      ? { _id: objectId }
      : { _id: objectId, owner_email: req.user.email };

    const updated = await facilitiesCollection.findOneAndUpdate(
      updateFilter,
      { $set: updateData },
      { returnDocument: "after" },
    );

    if (!updated) {
      res.status(404).json({
        success: false,
        message: "Facility not found.",
      });
      return;
    }

    res.status(200).json({
      success: true,
      message: "Facility updated successfully.",
      data: updated,
    });
  } catch (error: unknown) {
    next(error);
  }
};

// DELETE /facilities/:id — Admin-only deletion
export const deleteFacility = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({
        success: false,
        message: "Authentication required.",
      });
      return;
    }

    const objectId = parseObjectId(req.params.id);

    if (!objectId) {
      res.status(400).json({
        success: false,
        message: "Invalid facility ID format.",
      });
      return;
    }

    const existing = await facilitiesCollection.findOne({ _id: objectId });

    if (!existing) {
      res.status(404).json({
        success: false,
        message: "Facility not found.",
      });
      return;
    }

    const isAdmin = req.user.role === "admin";

    if (existing.owner_email !== req.user.email && !isAdmin) {
      res.status(403).json({
        success: false,
        message: "You are not authorized to delete this facility.",
      });
      return;
    }

    const deleteFilter = isAdmin
      ? { _id: objectId }
      : { _id: objectId, owner_email: req.user.email };

    const result = await facilitiesCollection.deleteOne(deleteFilter);

    if (result.deletedCount === 0) {
      res.status(404).json({
        success: false,
        message: "Facility not found.",
      });
      return;
    }

    res.status(200).json({
      success: true,
      message: "Facility deleted successfully.",
    });
  } catch (error: unknown) {
    next(error);
  }
};
