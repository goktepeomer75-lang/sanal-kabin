/**
 * Vercel Serverless Function: /api/tryon
 * Ücretsiz ve API anahtarı gerektirmeyen, çoklu yedekli sanal giydirme servisi.
 * Bir ücretsiz Hugging Face GPU havuzu yoğun olduğunda otomatik olarak diğerini dener.
 */

const HF_PROVIDERS = [
    {
        name: 'IDM-VTON (Birincil)',
        url: 'https://yisol-idm-vton.hf.space',
        apiPrefix: '',
        endpoint: '/call/tryon',
        buildData: (personPath, garmentPath) => [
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
    },
    {
        name: 'Kolors Virtual Try-On (Yedek 1)',
        url: 'https://kwai-kolors-kolors-virtual-try-on.hf.space',
        apiPrefix: '',
        endpoint: '/call/tryon',
        buildData: (personPath, garmentPath) => [
            { path: personPath, meta: { _type: 'gradio.FileData' } },
            { path: garmentPath, meta: { _type: 'gradio.FileData' } },
            0,    // seed
            true  // randomize seed
        ]
    },
    {
        name: 'OOTDiffusion (Yedek 2)',
        url: 'https://levihsu-ootdiffusion.hf.space',
        apiPrefix: '/gradio_api',
        endpoint: '/call/process_hd',
        buildData: (personPath, garmentPath) => [
            { path: personPath, meta: { _type: 'gradio.FileData' } },
            { path: garmentPath, meta: { _type: 'gradio.FileData' } },
            1,    // n_samples
            20,   // n_steps
            2.0,  // image_scale
            -1    // seed
        ]
    }
];

/**
 * Base64 görseli belirtilen Hugging Face Space sunucusuna yükleyip geçici dosya yolunu alır.
 */
async function uploadToGradio(spaceUrl, apiPrefix, base64Data, mimeType, fileName) {
    const buffer = Buffer.from(base64Data, 'base64');
    const blob = new Blob([buffer], { type: mimeType || 'image/jpeg' });

    const formData = new FormData();
    formData.append('files', blob, fileName);

    const uploadRes = await fetch(`${spaceUrl}${apiPrefix}/upload`, {
        method: 'POST',
        body: formData
    });

    if (!uploadRes.ok) {
        const errText = await uploadRes.text();
        throw new Error(`Görsel yükleme hatası (HTTP ${uploadRes.status}): ${errText}`);
    }

    const uploadedPaths = await uploadRes.json();
    if (!Array.isArray(uploadedPaths) || !uploadedPaths[0]) {
        throw new Error('Sunucudan dosya yolu alınamadı.');
    }

    return uploadedPaths[0];
}

/**
 * Gradio SSE (Server-Sent Events) akışını okuyup tamamlanan sonuç görselinin URL'sini çıkarır.
 */
async function waitForGradioResult(spaceUrl, apiPrefix, endpoint, eventId) {
    const streamRes = await fetch(`${spaceUrl}${apiPrefix}${endpoint}/${eventId}`);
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
                throw new Error(`Sunucu yoğun veya kota dolu (${payloadStr})`);
            }
            if (currentEvent === 'complete') {
                try {
                    const parsed = JSON.parse(payloadStr);
                    let outputFile = parsed?.[0];
                    // OOTDiffusion gibi bazı modeller listeyi [ { image: {...} } ] şeklinde döndürür
                    if (Array.isArray(outputFile) && outputFile[0]?.image) {
                        outputFile = outputFile[0].image;
                    }
                    if (outputFile?.url) return outputFile.url;
                    if (outputFile?.path) return `${spaceUrl}${apiPrefix}/file=${outputFile.path}`;
                } catch (e) {
                    throw new Error('AI çıktısı çözümlenemedi.');
                }
            }
        }
    }

    throw new Error('Sunucudan zamanında yanıt alınamadı.');
}

/**
 * Tek bir ücretsiz sağlayıcı üzerinden sanal giydirme işlemini dener.
 */
async function tryWithProvider(provider, personPart, garmentPart) {
    const prefix = provider.apiPrefix || '';
    const [personPath, garmentPath] = await Promise.all([
        uploadToGradio(provider.url, prefix, personPart.data, personPart.mimeType, 'person.jpg'),
        uploadToGradio(provider.url, prefix, garmentPart.data, garmentPart.mimeType, 'garment.jpg')
    ]);

    const callRes = await fetch(`${provider.url}${prefix}${provider.endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            data: provider.buildData(personPath, garmentPath)
        })
    });

    if (!callRes.ok) {
        const errText = await callRes.text();
        throw new Error(`Kuyruğa eklenemedi (HTTP ${callRes.status}): ${errText}`);
    }

    const callData = await callRes.json();
    const eventId = callData?.event_id;
    if (!eventId) {
        throw new Error('event_id alınamadı.');
    }

    return await waitForGradioResult(provider.url, prefix, provider.endpoint, eventId);
}
            }
        }
    }

    throw new Error('Sunucudan zamanında yanıt alınamadı.');
}

/**
 * Tek bir ücretsiz sağlayıcı üzerinden sanal giydirme işlemini dener.
 */
async function tryWithProvider(provider, personPart, garmentPart) {
    const [personPath, garmentPath] = await Promise.all([
        uploadToGradio(provider.url, provider.uploadPath || '/upload', personPart.data, personPart.mimeType, 'person.jpg'),
        uploadToGradio(provider.url, provider.uploadPath || '/upload', garmentPart.data, garmentPart.mimeType, 'garment.jpg')
    ]);

    const callRes = await fetch(`${provider.url}${provider.endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            data: provider.buildData(personPath, garmentPath)
        })
    });

    if (!callRes.ok) {
        const errText = await callRes.text();
        throw new Error(`Kuyruğa eklenemedi (HTTP ${callRes.status}): ${errText}`);
    }

    const callData = await callRes.json();
    const eventId = callData?.event_id;
    if (!eventId) {
        throw new Error('event_id alınamadı.');
    }

    return await waitForGradioResult(provider.url, provider.endpoint, eventId);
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

    const errors = [];
    let resultUrl = null;

    // Sağlayıcıları sırayla dene; biri başarılı olursa hemen devam et
    for (const provider of HF_PROVIDERS) {
        try {
            console.log(`Deneniyor: ${provider.name}...`);
            resultUrl = await tryWithProvider(provider, personPart, garmentPart);
            if (resultUrl) {
                console.log(`Başarılı: ${provider.name}`);
                break;
            }
        } catch (err) {
            console.warn(`${provider.name} başarısız:`, err?.message);
            errors.push(`${provider.name}: ${err?.message || 'Hata'}`);
        }
    }

    if (!resultUrl) {
        return res.status(500).json({
            error: {
                status: 'ALL_FREE_APIS_BUSY',
                message: `Tüm ücretsiz AI sunucuları şu an yoğun:\n${errors.join('\n')}`
            }
        });
    }

    try {
        // Sonuç görselini indirip Base64'e çevir
        const imgRes = await fetch(resultUrl);
        if (!imgRes.ok) {
            throw new Error('Oluşturulan görsel indirilemedi.');
        }
        const imgArrayBuffer = await imgRes.arrayBuffer();
        const resultBase64 = Buffer.from(imgArrayBuffer).toString('base64');
        const resultMime = imgRes.headers.get('content-type') || 'image/png';

        // index.html'in beklediği Gemini uyumlu JSON formatında döndür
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
        return res.status(500).json({
            error: {
                status: 'IMAGE_DOWNLOAD_ERROR',
                message: err?.message || 'Oluşturulan görsel indirilirken hata oluştu.'
            }
        });
    }
}
