/**
 * Vercel Serverless Function: /api/tryon
 * Gemini API anahtarını sunucu tarafında gizler (process.env.GEMINI_API_KEY)
 * ve tarayıcıdan gelen sanal giydirme (virtual try-on) isteklerini Google AI'a iletir.
 */
export default async function handler(req, res) {
    // Sadece POST isteklerine izin ver
    if (req.method !== 'POST') {
        return res.status(405).json({ error: { message: 'Sadece POST istekleri desteklenir.' } });
    }

    // Vercel Environment Variables'dan anahtarı oku (yoksa istemciden gelen yedek anahtarı dene)
    const serverKey = (process.env.GEMINI_API_KEY || '').trim();
    const clientKey = (req.body?.customApiKey || '').trim();
    const apiKey = clientKey || serverKey;

    if (!apiKey) {
        return res.status(500).json({
            error: {
                status: 'MISSING_API_KEY',
                message: 'Sunucuda GEMINI_API_KEY tanımlı değil. Vercel ayarlarından Environment Variables ekleyin veya Ayarlar kısmından anahtar girin.'
            }
        });
    }

    const { partsPayload } = req.body || {};
    if (!Array.isArray(partsPayload) || partsPayload.length < 2) {
        return res.status(400).json({
            error: { message: 'Geçersiz istek verisi. Fotoğraf ve en az bir kıyafet gereklidir.' }
        });
    }

    const apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-image:generateContent?key=${encodeURIComponent(apiKey)}`;

    try {
        const googleRes = await fetch(apiUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                contents: [{ role: 'user', parts: partsPayload }],
                generationConfig: { responseModalities: ['IMAGE'] }
            })
        });

        const rawText = await googleRes.text();
        let data = null;
        try {
            data = JSON.parse(rawText);
        } catch {
            data = { error: { message: rawText } };
        }

        // Google'dan dönen HTTP durum kodunu ve yanıtı olduğu gibi istemciye ilet
        return res.status(googleRes.status).json(data);
    } catch (err) {
        console.error('Try-on proxy error:', err);
        return res.status(500).json({
            error: { message: err?.message || 'Sunucu bağlantı hatası oluştu.' }
        });
    }
}