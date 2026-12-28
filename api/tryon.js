/**
 * Vercel Serverless Function: /api/tryon
 * Ücretsiz ve API anahtarı gerektirmeyen sanal giydirme (Virtual Try-On) servisi.
 * Hugging Face Spaces üzerindeki açık kaynaklı IDM-VTON (Gradio) modelini kullanır
 * ve sonucu index.html'in beklediği Gemini uyumlu JSON formatında geri döndürür.
 */

const HF_SPACE_URL = 'https://yisol-idm-vton.hf.space';

/**
 * Base64 görseli Hugging Face Space sunucusuna yükleyip geçici dosya yolunu alır.
 */
async function uploadToGradio(base64Data, mimeType, fileName) {
    const buffer = Buffer.from(base64Data, 'base64');
    const blob = new Blob([buffer], { type: mimeType || 'image/jpeg' });

    const formData = new FormData();
    formData.append('files', blob, fileName);

    const uploadRes = await fetch(`${HF_SPACE_URL}/upload`, {
        method: 'POST',
        body: formData
    });

    if (!uploadRes.ok) {
        const errText = await uploadRes.text();
        throw new Error(`Görsel yükleme hatası (HTTP ${uploadRes.status}): ${errText}`);
    }

    const uploadedPaths = await uploadRes.json();
    if (!Array.isArray(uploadedPaths) || !uploadedPaths[0]) {
        throw new Error('Hugging Face sunucusundan dosya yolu alınamadı.');
    }

    return uploadedPaths[0];
}

/**
 * Gradio SSE (Server-Sent Events) akışını okuyup tamamlanan sonuç görselinin URL'sini çıkarır.
 */
async function waitForGradioResult(eventId) {
    const streamRes = await fetch(`${HF_SPACE_URL}/call/tryon/${eventId}`);
    if (!streamRes.ok) {
        const errText = await streamRes.text();
        throw new Error(`Sonuç akışı hatası (HTTP ${streamRes.status}): ${errText}`);
    }

    const rawSse = await streamRes.text();
    const lines = rawSse.split('\n');

    let currentEvent = '';
    for (const line of lines) {
        if (line.startsWith('event:')) {
            currentEvent = line.replace('event:', '').trim();
        } else if (line.startsWith('data:')) {
            const payloadStr = line.replace('data:', '').trim();
            if (currentEvent === 'error') {
                throw new Error(`Ücretsiz AI sunucusu yoğun veya hata verdi: ${payloadStr}`);
            }
            if (currentEvent === 'complete') {
                try {
                    const parsed = JSON.parse(payloadStr);
                    const outputFile = parsed?.[0];
                    if (outputFile?.url) return outputFile.url;
                    if (outputFile?.path) return `${HF_SPACE_URL}/file=${outputFile.path}`;
                } catch (e) {
                    throw new Error('AI çıktısı çözümlenemedi.');
                }
            }
        }
    }

    throw new Error('Ücretsiz AI sunucusundan zamanında yanıt alınamadı. Lütfen birkaç saniye sonra tekrar deneyin.');
}

export default async function handler(req, res) {
    // Sadece POST isteklerine izin ver
    if (req.method !== 'POST') {
        return res.status(405).json({ error: { message: 'Sadece POST istekleri desteklenir.' } });
    }

    const { partsPayload } = req.body || {};
    if (!Array.isArray(partsPayload) || partsPayload.length < 2) {
        return res.status(400).json({
            error: { message: 'Geçersiz istek verisi. Fotoğraf ve en az bir kıyafet gereklidir.' }
        });
    }

    // index.html'den gelen görsel parçalarını ayıkla (1. görsel: kişi, 2. görsel: kıyafet)
    const imageParts = partsPayload.filter((p) => p && p.inlineData && p.inlineData.data);
    if (imageParts.length < 2) {
        return res.status(400).json({
            error: { message: 'En az bir kişi fotoğrafı ve bir kıyafet fotoğrafı gereklidir.' }
        });
    }

    const personPart = imageParts[0].inlineData;
    const garmentPart = imageParts[1].inlineData;

    try {
        // 1) Fotoğrafları ücretsiz Hugging Face Space'e yükle
        const [personPath, garmentPath] = await Promise.all([
            uploadToGradio(personPart.data, personPart.mimeType, 'person.jpg'),
            uploadToGradio(garmentPart.data, garmentPart.mimeType, 'garment.jpg')
        ]);

        // 2) IDM-VTON Gradio tryon kuyruğuna istek gönder
        const callRes = await fetch(`${HF_SPACE_URL}/call/tryon`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                data: [
                    {
                        background: { path: personPath, meta: { _type: 'gradio.FileData' } },
                        layers: [],
                        composite: null
                    },
                    { path: garmentPath, meta: { _type: 'gradio.FileData' } },
                    'Clothing item',
                    true,  // otomatik maskeleme (auto_mask)
                    false, // otomatik kırpma (is_checked_crop)
                    30,    // denoise steps
                    42     // seed
                ]
            })
        });

        if (!callRes.ok) {
            const errText = await callRes.text();
            throw new Error(`AI kuyruğuna eklenemedi (HTTP ${callRes.status}): ${errText}`);
        }

        const callData = await callRes.json();
        const eventId = callData?.event_id;
        if (!eventId) {
            throw new Error('Hugging Face sunucusundan event_id alınamadı.');
        }

        // 3) İşlemin bitmesini bekle ve sonuç görsel URL'sini al
        const resultUrl = await waitForGradioResult(eventId);

        // 4) Sonuç görselini indirip Base64'e çevir
        const imgRes = await fetch(resultUrl);
        if (!imgRes.ok) {
            throw new Error('Oluşturulan görsel indirilemedi.');
        }
        const imgArrayBuffer = await imgRes.arrayBuffer();
        const resultBase64 = Buffer.from(imgArrayBuffer).toString('base64');
        const resultMime = imgRes.headers.get('content-type') || 'image/png';

        // 5) index.html'i değiştirmene gerek kalmaması için Gemini uyumlu JSON formatında döndür
        return res.status(200).json({
            candidates: [
                {
                    content: {
                        parts: [
                            {
                                inlineData: {
                                    mimeType: resultMime,
                                    data: resultBase64
                                }
                            }
                        ]
                    }
                }
            ]
        });
    } catch (err) {
        console.error('Free try-on error:', err);
        return res.status(500).json({
            error: {
                status: 'FREE_API_ERROR',
                message: err?.message || 'Ücretsiz sanal giydirme servisinde bir hata oluştu.'
            }
        });
    }
}
