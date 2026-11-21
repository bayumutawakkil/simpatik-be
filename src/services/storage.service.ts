import fs from "fs";
import path from "path";
import { env } from "../config/env";
import { resolveUploadPath } from "../security";
import { createClient, SupabaseClient } from "@supabase/supabase-js";

export interface StorageFile {
  originalname: string;
  mimetype: string;
  size?: number;
  buffer?: Buffer;
  path?: string;
  filename?: string;
}

export interface SaveResult {
  storagePath: string;
  filename: string;
}

export interface StorageService {
  save(file: StorageFile): Promise<SaveResult>;
  get(storagePath: string): Promise<{ localPath?: string; buffer?: Buffer; contentType?: string }>;
  delete(storagePath: string): Promise<void>;
}

export class LocalStorageDriver implements StorageService {
  private uploadDir: string;

  constructor(uploadDir = env.UPLOAD_DIR) {
    this.uploadDir = path.resolve(uploadDir);
    if (!fs.existsSync(this.uploadDir)) {
      fs.mkdirSync(this.uploadDir, { recursive: true });
    }
  }

  async save(file: StorageFile): Promise<SaveResult> {
    const ext = path.extname(file.originalname);
    const filename = `${Date.now()}-${Math.random().toString(36).slice(2)}${ext}`;
    const targetPath = path.join(this.uploadDir, filename);

    if (file.buffer) {
      await fs.promises.writeFile(targetPath, file.buffer);
    } else if (file.path) {
      if (file.path !== targetPath) {
        await fs.promises.copyFile(file.path, targetPath);
      }
    } else {
      throw new Error("File buffer atau path tidak tersedia");
    }

    return { storagePath: filename, filename };
  }

  async get(storagePath: string): Promise<{ localPath: string }> {
    const resolved = resolveUploadPath(this.uploadDir, storagePath);
    if (!resolved || !fs.existsSync(resolved)) {
      throw new Error("Berkas tidak ditemukan");
    }
    return { localPath: resolved };
  }

  async delete(storagePath: string): Promise<void> {
    const resolved = resolveUploadPath(this.uploadDir, storagePath);
    if (resolved && fs.existsSync(resolved)) {
      await fs.promises.unlink(resolved);
    }
  }
}

export class SupabaseStorageDriver implements StorageService {
  private supabase: SupabaseClient;
  private bucket: string;

  constructor() {
    if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
      throw new Error("SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY wajib diisi jika menggunakan Supabase Storage");
    }
    this.supabase = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);
    this.bucket = env.SUPABASE_STORAGE_BUCKET;
  }

  async save(file: StorageFile): Promise<SaveResult> {
    const ext = path.extname(file.originalname);
    const filename = `${Date.now()}-${Math.random().toString(36).slice(2)}${ext}`;
    let fileBody: Buffer;

    if (file.buffer) {
      fileBody = file.buffer;
    } else if (file.path) {
      fileBody = await fs.promises.readFile(file.path);
    } else {
      throw new Error("File buffer atau path tidak tersedia");
    }

    const { error } = await this.supabase.storage.from(this.bucket).upload(filename, fileBody, {
      contentType: file.mimetype,
      upsert: false,
    });

    if (error) {
      throw new Error(`Gagal mengunggah berkas ke Supabase: ${error.message}`);
    }

    return { storagePath: filename, filename };
  }

  async get(storagePath: string): Promise<{ buffer: Buffer; contentType?: string }> {
    const safeName = path.basename(storagePath);
    const { data, error } = await this.supabase.storage.from(this.bucket).download(safeName);

    if (error || !data) {
      throw new Error(`Gagal mengunduh berkas dari Supabase: ${error?.message || "Berkas tidak ditemukan"}`);
    }

    const arrayBuffer = await data.arrayBuffer();
    return { buffer: Buffer.from(arrayBuffer), contentType: data.type };
  }

  async delete(storagePath: string): Promise<void> {
    const safeName = path.basename(storagePath);
    const { error } = await this.supabase.storage.from(this.bucket).remove([safeName]);
    if (error) {
      console.warn("[WARN] Gagal menghapus berkas dari Supabase:", error.message);
    }
  }
}

export function getStorageService(): StorageService {
  if (env.STORAGE_DRIVER === "supabase") {
    return new SupabaseStorageDriver();
  }

  if (process.env.VERCEL && process.env.NODE_ENV === "production") {
    throw new Error("Local storage driver tidak diizinkan di production Vercel. Gunakan Supabase Storage.");
  }

  return new LocalStorageDriver();
}
