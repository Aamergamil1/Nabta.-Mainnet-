import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || "";
const SUPABASE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.SUPABASE_ANON_KEY ||
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
  "";

function getSupabase() {
  if (!SUPABASE_URL || !SUPABASE_KEY) {
    throw new Error("Missing SUPABASE_URL or Supabase key environment variables.");
  }
  return createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
}

function normalizeHandle(val) {
  return String(val ?? "").trim().replace(/^@+/, "").toLowerCase();
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  try {
    const supabase = getSupabase();

    if (req.method === "GET") {
      const username = normalizeHandle(req.query?.username || "");
      if (!username) {
        return res.status(400).json({ success: false, error: "Username is required." });
      }

      const { data, error } = await supabase
        .from("merchants")
        .select("id, pi_username, store_name, location, bio, avatar_url, photo_url, is_active, created_at, updated_at")
        .eq("pi_username", username)
        .maybeSingle();

      if (error) {
        return res.status(500).json({ success: false, error: error.message });
      }

      return res.status(200).json({ success: true, merchant: data || null });
    }

    if (req.method === "POST" || req.method === "PATCH") {
      const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
      const piUsername = normalizeHandle(body.pi_username || body.username || "");
      const storeName = String(body.store_name || "").trim();
      const location = String(body.location || "").trim();
      const bio = String(body.bio || "").trim();
      const deletePhoto = Boolean(body.delete_photo);

      if (!piUsername || !storeName) {
        return res.status(400).json({ success: false, error: "pi_username and store_name are required." });
      }

      const { data: existing, error: fetchError } = await supabase
        .from("merchants")
        .select("avatar_url, photo_url")
        .eq("pi_username", piUsername)
        .maybeSingle();

      if (fetchError) {
        return res.status(500).json({ success: false, error: fetchError.message });
      }

      let finalPhoto = null;
      if (deletePhoto) {
        finalPhoto = null;
      } else if ("avatar_url" in body || "photo_url" in body) {
        const incomingPhoto = String(body.avatar_url ?? body.photo_url ?? "").trim();
        finalPhoto = incomingPhoto ? incomingPhoto : null;
      } else {
        finalPhoto = existing?.avatar_url ?? existing?.photo_url ?? null;
      }

      const rowPayload = {
        pi_username: piUsername,
        store_name: storeName,
        location,
        bio,
        avatar_url: finalPhoto,
        photo_url: finalPhoto
      };

      const { data: saved, error: upsertError } = await supabase
        .from("merchants")
        .upsert(rowPayload, { onConflict: "pi_username" })
        .select("id, pi_username, store_name, location, bio, avatar_url, photo_url, is_active, created_at, updated_at")
        .single();

      if (upsertError) {
        return res.status(500).json({ success: false, error: upsertError.message });
      }

      return res.status(200).json({ success: true, merchant: saved });
    }

    return res.status(405).json({ success: false, error: "Method not allowed." });
  } catch (err) {
    return res.status(500).json({
      success: false,
      error: err?.message || "Internal server error."
    });
  }
}
