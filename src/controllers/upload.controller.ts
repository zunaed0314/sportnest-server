import type { NextFunction, Request, Response } from "express";
import { cloudinary } from "../config/cloudinary";

type UploadedFile = {
  buffer: Buffer;
  mimetype: string;
  size: number;
};

const MAX_BYTES = 5 * 1024 * 1024;
const ALLOWED_MIME = ["image/jpeg", "image/png", "image/webp", "image/avif"];

const uploadBufferToCloudinary = (
  buffer: Buffer,
): Promise<{
  secure_url: string;
  public_id: string;
  width: number;
  height: number;
}> =>
  new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: "sportnest/facilities",
        resource_type: "image",
        allowed_formats: ["jpg", "jpeg", "png", "webp", "avif"],
        transformation: [
          { width: 1600, crop: "limit", quality: "auto", fetch_format: "auto" },
        ],
      },
      (err, result) => {
        if (err || !result) return reject(err ?? new Error("Upload failed."));
        resolve({
          secure_url: result.secure_url,
          public_id: result.public_id,
          width: result.width,
          height: result.height,
        });
      },
    );
    stream.end(buffer);
  });

// POST /uploads — admin-only, accepts 1–6 image files under "files"
export const uploadImages = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    if (!req.user) {
      res
        .status(401)
        .json({ success: false, message: "Authentication required." });
      return;
    }

    const files = (req.files as UploadedFile[] | undefined) ?? [];

    if (files.length === 0) {
      res.status(400).json({ success: false, message: "No files provided." });
      return;
    }

    if (files.length > 6) {
      res.status(400).json({
        success: false,
        message: "You can upload at most 6 images per request.",
      });
      return;
    }

    for (const file of files) {
      if (!ALLOWED_MIME.includes(file.mimetype)) {
        res.status(400).json({
          success: false,
          message: `Unsupported file type: ${file.mimetype}`,
        });
        return;
      }
      if (file.size > MAX_BYTES) {
        res.status(400).json({
          success: false,
          message: "Each image must be under 5 MB.",
        });
        return;
      }
    }

    const results = await Promise.all(
      files.map((file) => uploadBufferToCloudinary(file.buffer)),
    );

    res.status(200).json({
      success: true,
      data: results.map((r) => ({
        url: r.secure_url,
        public_id: r.public_id,
        width: r.width,
        height: r.height,
      })),
    });
  } catch (err) {
    next(err);
  }
};

// DELETE /uploads?publicId=sportnest/facilities/... — admin-only cleanup
export const deleteImage = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    if (!req.user) {
      res
        .status(401)
        .json({ success: false, message: "Authentication required." });
      return;
    }

    const raw = req.query.publicId;
    const publicId = typeof raw === "string" ? raw.trim() : "";

    if (!publicId || !publicId.startsWith("sportnest/")) {
      res.status(400).json({ success: false, message: "Invalid public id." });
      return;
    }

    await cloudinary.uploader.destroy(publicId, { invalidate: true });
    res.status(200).json({ success: true, message: "Image deleted." });
  } catch (err) {
    next(err);
  }
};
