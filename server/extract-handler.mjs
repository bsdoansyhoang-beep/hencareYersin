// Xử lý chung cho Netlify Function và Vercel Function: /api/extract-patient
// Nhận ảnh thông tin bệnh nhân, dùng Claude đọc và trả về các trường hành chính.
// Chỉ bác sĩ đã đăng nhập (phiên Supabase) mới gọi được, để không ai khác tiêu khóa API.
import Anthropic from "@anthropic-ai/sdk";

const MODEL = "claude-opus-5-5";
const SUPABASE_URL = process.env.SUPABASE_URL || "https://kpfmwvxwopoqxhuzigsy.supabase.co";
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || "sb_publishable_efBzzQcdIs-H4zmehroWaQ_YsIw_Tuf";

const KEYS = ["hoTen", "ngaySinh", "gioiTinh", "maKCB", "diaChi", "dienThoai", "doiTuong", "soThe", "hanThe", "chanDoan"];
const SCHEMA = {
  type: "object",
  properties: Object.fromEntries(KEYS.map((k) => [k, { type: "string" }])),
  required: KEYS,
  additionalProperties: false,
};
const PROMPT = `Đây là ảnh chụp thông tin hành chính của một bệnh nhân (màn hình phần mềm bệnh viện, phiếu khám, thẻ BHYT...).
Đọc kỹ ảnh và điền các trường sau, giữ nguyên chính tả tiếng Việt có dấu như trong ảnh. Trường nào ảnh không có thì để chuỗi rỗng "", không đoán.
- hoTen: họ và tên bệnh nhân, viết hoa chữ cái đầu mỗi từ (ví dụ "Huỳnh Võ Lê Vy")
- ngaySinh: ngày sinh dạng dd/mm/yyyy
- gioiTinh: "Nam" hoặc "Nữ"
- maKCB: mã khám chữa bệnh / mã bệnh nhân / mã y tế
- diaChi: địa chỉ đầy đủ
- dienThoai: số điện thoại, chỉ gồm chữ số
- doiTuong: đối tượng (ví dụ "BHYT", "Viện phí", "Dịch vụ")
- soThe: số thẻ BHYT
- hanThe: hạn thẻ BHYT dạng dd/mm/yyyy
- chanDoan: toàn bộ chẩn đoán kèm mã ICD, các chẩn đoán ngăn cách bởi " / "
Không điền thông tin điều trị (thuốc, liều lượng, ngày tái khám).`;
const MEDIA = ["image/jpeg", "image/png", "image/webp", "image/gif"];

const json = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8" } });

async function isDoctor(token) {
  if (!token) return false;
  const h = { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` };
  const u = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: h });
  if (!u.ok) return false;
  const user = await u.json();
  const r = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(user.id)}&select=role`, { headers: h });
  if (!r.ok) return false;
  const rows = await r.json();
  return Array.isArray(rows) && rows[0]?.role === "doctor";
}

export async function handleExtract(req) {
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });

  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  try {
    if (!(await isDoctor(token))) return json(401, { error: "Phiên đăng nhập bác sĩ đã hết hạn, vui lòng đăng nhập lại." });
  } catch {
    return json(502, { error: "Không kiểm tra được đăng nhập (Supabase)." });
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return json(500, { error: "Chưa cấu hình ANTHROPIC_API_KEY trên máy chủ (Vercel/Netlify)." });

  let body;
  try { body = await req.json(); } catch { return json(400, { error: "Dữ liệu gửi lên không hợp lệ." }); }
  const image = body?.image;
  if (!image || !MEDIA.includes(image.mediaType) || typeof image.data !== "string") {
    return json(400, { error: "Ảnh không hợp lệ (chỉ nhận JPEG, PNG, WEBP, GIF)." });
  }

  const client = new Anthropic({ apiKey, timeout: 25_000, maxRetries: 1 });
  try {
    const response = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 4000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } },
      messages: [{
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: image.mediaType, data: image.data } },
          { type: "text", text: PROMPT },
        ],
      }],
    });
    if (response.stop_reason === "refusal") return json(422, { error: "AI từ chối xử lý ảnh này." });
    if (response.stop_reason === "max_tokens") return json(502, { error: "Kết quả nhận dạng bị cắt ngang, thử lại." });
    const text = response.content.filter((b) => b.type === "text").map((b) => b.text).join("");
    const data = JSON.parse(text);
    const patient = Object.fromEntries(KEYS.map((k) => [k, typeof data[k] === "string" ? data[k].trim() : ""]));
    return json(200, { patient });
  } catch (err) {
    console.error("Claude API error:", err?.status, err?.message);
    if (err instanceof Anthropic.AuthenticationError) return json(500, { error: "ANTHROPIC_API_KEY không hợp lệ." });
    if (err instanceof Anthropic.RateLimitError) return json(429, { error: "Hệ thống AI đang bận, thử lại sau ít phút." });
    if (err instanceof Anthropic.APIError) return json(502, { error: `Lỗi AI (${err.status ?? "?"}).` });
    if (err instanceof SyntaxError) return json(502, { error: "Không đọc được kết quả nhận dạng." });
    return json(500, { error: "Lỗi máy chủ." });
  }
}
