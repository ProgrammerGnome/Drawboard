// Rajzfal - Fő alkalmazás logika (GitHub contents/ tárolással)
const STORAGE_KEY_USAGE = 'rajzfal_api_usage_v1';
const STORAGE_KEY_LOCAL_SETTINGS = 'rajzfal_local_settings_v2';

let artworks = [];
let selectedArtworkId = null;
let dataJsonSha = null; // GitHub API frissítéshez szükséges SHA

// DOM elemek
const wallGrid = document.getElementById('wallGrid');
const apiUsageCountEl = document.getElementById('apiUsageCount');
const apiUsageLimitEl = document.getElementById('apiUsageLimit');
const storageStatusEl = document.getElementById('storageStatus');

// Modálok
const uploadModal = document.getElementById('uploadModal');
const detailModal = document.getElementById('detailModal');
const settingsModal = document.getElementById('settingsModal');

// Inicializálás
document.addEventListener('DOMContentLoaded', async () => {
    updateSpongeUI();
    bindEvents();
    await loadArtworksFromGitHubOrLocal();
});

// Konfiguráció kiolvasása (localStorage felülírja a config.js-t)
function getSettings() {
    let local = {};
    try {
        local = JSON.parse(localStorage.getItem(STORAGE_KEY_LOCAL_SETTINGS) || '{}');
    } catch { local = {}; }

    const cfg = (typeof CONFIG !== 'undefined') ? CONFIG : {};
    return {
        geminiApiKey: (local.geminiApiKey || cfg.GEMINI_API_KEY || '').trim(),
        geminiModel: cfg.GEMINI_MODEL || 'gemini-2.5-flash',
        dailyLimit: cfg.DAILY_LIMIT || 15,
        critiquePrompt: cfg.CRITIQUE_PROMPT || 'Adj rövid, őszinte és építő jellegű kritikát erről a rajzról magyarul.',
        ghOwner: (local.ghOwner || cfg.GITHUB_OWNER || '').trim(),
        ghRepo: (local.ghRepo || cfg.GITHUB_REPO || '').trim(),
        ghBranch: (local.ghBranch || cfg.GITHUB_BRANCH || 'main').trim(),
        ghToken: (local.ghToken || cfg.GITHUB_TOKEN || '').trim(),
        contentsDir: (cfg.CONTENTS_DIR || 'contents').replace(/^\/|\/$/g, '')
    };
}

function hasGitHubWriteAccess(s) {
    return Boolean(s.ghOwner && s.ghRepo && s.ghToken);
}

// Napi API számláló (szivacs)
function getTodayUsage() {
    const today = new Date().toISOString().slice(0, 10);
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY_USAGE) || '{}');
    if (saved.date !== today) return { date: today, count: 0 };
    return saved;
}

function incrementUsage() {
    const usage = getTodayUsage();
    usage.count += 1;
    localStorage.setItem(STORAGE_KEY_USAGE, JSON.stringify(usage));
    updateSpongeUI();
}

function resetUsage() {
    const today = new Date().toISOString().slice(0, 10);
    localStorage.setItem(STORAGE_KEY_USAGE, JSON.stringify({ date: today, count: 0 }));
    updateSpongeUI();
}

function updateSpongeUI() {
    const s = getSettings();
    const usage = getTodayUsage();
    apiUsageCountEl.textContent = usage.count;
    apiUsageLimitEl.textContent = s.dailyLimit;
}

// UTF-8 biztonságos Base64 kódolás / dekódolás
function utf8ToBase64(str) {
    const bytes = new TextEncoder().encode(str);
    let binary = '';
    bytes.forEach(b => binary += String.fromCharCode(b));
    return btoa(binary);
}

function base64ToUtf8(base64) {
    const binary = atob(base64.replace(/\s/g, ''));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new TextDecoder().decode(bytes);
}

// --- GITHUB API MŰVELETEK ---
function getGitHubHeaders(token) {
    const headers = {
        'Accept': 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28'
    };
    if (token) headers['Authorization'] = `Bearer ${token}`;
    return headers;
}

async function githubPutFile(path, base64Content, message, existingSha = null) {
    const s = getSettings();
    const url = `https://api.github.com/repos/${s.ghOwner}/${s.ghRepo}/contents/${path}`;
    const body = {
        message: message,
        content: base64Content,
        branch: s.ghBranch
    };
    if (existingSha) body.sha = existingSha;

    const res = await fetch(url, {
        method: 'PUT',
        headers: {
            ...getGitHubHeaders(s.ghToken),
            'Content-Type': 'application/json'
        },
        body: JSON.stringify(body)
    });

    if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || `GitHub API hiba: ${res.status}`);
    }
    return await res.json();
}

async function githubDeleteFile(path, sha, message) {
    const s = getSettings();
    const url = `https://api.github.com/repos/${s.ghOwner}/${s.ghRepo}/contents/${path}`;
    const res = await fetch(url, {
        method: 'DELETE',
        headers: {
            ...getGitHubHeaders(s.ghToken),
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            message: message,
            sha: sha,
            branch: s.ghBranch
        })
    });
    if (!res.ok && res.status !== 404) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || `GitHub törlési hiba: ${res.status}`);
    }
}

async function getGitHubFileSha(path) {
    const s = getSettings();
    const url = `https://api.github.com/repos/${s.ghOwner}/${s.ghRepo}/contents/${path}?ref=${encodeURIComponent(s.ghBranch)}`;
    const res = await fetch(url, { headers: getGitHubHeaders(s.ghToken) });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Nem sikerült lekérdezni a fájlt (${res.status})`);
    const data = await res.json();
    return data.sha;
}

// Adatok betöltése a contents/data.json-ból
async function loadArtworksFromGitHubOrLocal() {
    const s = getSettings();
    const dataPath = `${s.contentsDir}/data.json`;

    // Ha van GitHub API beállítás, onnan kérjük le (mindig a legfrissebb, cache nélkül)
    if (s.ghOwner && s.ghRepo) {
        try {
            storageStatusEl.innerHTML = `Kapcsolódás: <code>${s.ghOwner}/${s.ghRepo}/${s.contentsDir}</code>...`;
            const url = `https://api.github.com/repos/${s.ghOwner}/${s.ghRepo}/contents/${dataPath}?ref=${encodeURIComponent(s.ghBranch)}`;
            const res = await fetch(url, { headers: getGitHubHeaders(s.ghToken) });
            if (res.status === 404) {
                artworks = [];
                dataJsonSha = null;
            } else if (res.ok) {
                const fileObj = await res.json();
                dataJsonSha = fileObj.sha;
                artworks = JSON.parse(base64ToUtf8(fileObj.content));
            }
            storageStatusEl.innerHTML = `GitHub tároló aktív: <code>${s.contentsDir}/</code>` + (s.ghToken ? ' (Írás/Olvasás)' : ' (Csak olvasás)');
            renderWall();
            return;
        } catch (err) {
            console.warn('GitHub API betöltési hiba, próbálkozás relatív útvonallal:', err);
        }
    }

    // Alapértelmezett: relatív betöltés a GitHub Pages-ről (contents/data.json)
    try {
        const res = await fetch(`${dataPath}?t=${Date.now()}`);
        if (res.ok) {
            artworks = await res.json();
            storageStatusEl.innerHTML = `Megjelenítés: <code>${s.contentsDir}/data.json</code> (Feltöltéshez add meg a GitHub tokent a ⚙️ Beállításokban)`;
        } else {
            artworks = [];
        }
    } catch {
        artworks = [];
    }
    renderWall();
}

// Képek kirajzolása
function renderWall() {
    wallGrid.innerHTML = '';

    if (artworks.length === 0) {
        wallGrid.innerHTML = `
            <div class="empty-state chalk-font">
                Még üres a krétatábla.<br>Kattints a jobb felső <strong>+</strong> gombra az első rajz feltöltéséhez a <code>contents/</code> mappába!
            </div>
        `;
        return;
    }

    artworks.forEach(art => {
        const card = document.createElement('div');
        card.className = 'art-card';
        const hasCritique = Boolean(art.critique && art.critique.trim() !== '');

        card.innerHTML = `
            <div class="art-image-wrapper" data-id="${art.id}">
                <img src="${art.imageUrl}" alt="${escapeHtml(art.title)}">
                <div class="art-title">${escapeHtml(art.title)}</div>
            </div>
            ${
                hasCritique
                    ? `<div class="chalk-critique-preview" data-id="${art.id}" title="Kattints a teljes kritikához">${escapeHtml(art.critique)}</div>`
                    : `<button class="btn-critique-request" data-critique-id="${art.id}">✨ Kritika kérése az LLM-től</button>`
            }
        `;
        wallGrid.appendChild(card);
    });
}

// Eseménykezelők
function bindEvents() {
    document.getElementById('openUploadBtn').addEventListener('click', () => {
        document.getElementById('artTitleInput').value = '';
        document.getElementById('artFileInput').value = '';
        openModal(uploadModal);
    });

    document.getElementById('openSettingsBtn').addEventListener('click', () => {
        const s = getSettings();
        document.getElementById('apiKeyInput').value = s.geminiApiKey;
        document.getElementById('ghOwnerInput').value = s.ghOwner;
        document.getElementById('ghRepoInput').value = s.ghRepo;
        document.getElementById('ghBranchInput').value = s.ghBranch;
        document.getElementById('ghTokenInput').value = s.ghToken;
        openModal(settingsModal);
    });

    document.getElementById('saveSettingsBtn').addEventListener('click', async () => {
        const newLocal = {
            geminiApiKey: document.getElementById('apiKeyInput').value.trim(),
            ghOwner: document.getElementById('ghOwnerInput').value.trim(),
            ghRepo: document.getElementById('ghRepoInput').value.trim(),
            ghBranch: document.getElementById('ghBranchInput').value.trim() || 'main',
            ghToken: document.getElementById('ghTokenInput').value.trim()
        };
        localStorage.setItem(STORAGE_KEY_LOCAL_SETTINGS, JSON.stringify(newLocal));
        closeModal(settingsModal);
        updateSpongeUI();
        await loadArtworksFromGitHubOrLocal();
    });

    document.getElementById('resetSpongeBtn').addEventListener('click', () => {
        if (confirm('Nullázod a napi API hívás számlálót?')) resetUsage();
    });

    document.querySelectorAll('[data-close]').forEach(btn => {
        btn.addEventListener('click', () => closeModal(document.getElementById(btn.getAttribute('data-close'))));
    });

    document.getElementById('uploadOnlyBtn').addEventListener('click', () => handleUpload(false));
    document.getElementById('uploadAndCritiqueBtn').addEventListener('click', () => handleUpload(true));

    wallGrid.addEventListener('click', (e) => {
        const critiqueBtn = e.target.closest('[data-critique-id]');
        if (critiqueBtn) {
            requestCritiqueForArtwork(critiqueBtn.getAttribute('data-critique-id'), critiqueBtn);
            return;
        }
        const openTrigger = e.target.closest('[data-id]');
        if (openTrigger) openDetailModal(openTrigger.getAttribute('data-id'));
    });

    document.getElementById('detailRequestCritiqueBtn').addEventListener('click', async (e) => {
        if (!selectedArtworkId) return;
        await requestCritiqueForArtwork(selectedArtworkId, e.target);
        openDetailModal(selectedArtworkId);
    });

    document.getElementById('detailDeleteBtn').addEventListener('click', async () => {
        if (!selectedArtworkId) return;
        await deleteArtwork(selectedArtworkId);
    });
}

function openModal(modal) { modal.classList.remove('hidden'); }
function closeModal(modal) { modal.classList.add('hidden'); }

// Új kép feltöltése a GitHub contents/ mappába
function handleUpload(withCritique) {
    const s = getSettings();
    if (!hasGitHubWriteAccess(s)) {
        alert('A GitHub-ra történő feltöltéshez add meg a felhasználónevet, a repository nevét és a GitHub tokent a ⚙️ Beállítások menüben (vagy a config.js-ben)!');
        return;
    }

    const fileInput = document.getElementById('artFileInput');
    const titleInput = document.getElementById('artTitleInput');
    const file = fileInput.files[0];
    if (!file) {
        alert('Kérlek válassz ki egy képfájlt!');
        return;
    }

    const uploadBtn = withCritique
        ? document.getElementById('uploadAndCritiqueBtn')
        : document.getElementById('uploadOnlyBtn');
    const originalText = uploadBtn.textContent;
    uploadBtn.disabled = true;
    uploadBtn.textContent = '⏳ Feltöltés GitHub-ra...';

    const reader = new FileReader();
    reader.onload = async (event) => {
        try {
            const dataUrl = event.target.result;
            const base64Image = dataUrl.split(',')[1];
            const ext = (file.name.split('.').pop() || 'png').toLowerCase().replace(/[^a-z0-9]/g, '');
            const id = 'art_' + Date.now();
            const imagePath = `${s.contentsDir}/${id}.${ext}`;
            const title = titleInput.value.trim() || file.name.replace(/\.[^/.]+$/, '');

            // 1. Kép feltöltése a contents/ mappába
            const imgRes = await githubPutFile(
                imagePath,
                base64Image,
                `Új rajz feltöltése: ${title}`
            );

            // 2. Opcionális LLM kritika még a data.json mentése előtt
            let critiqueText = '';
            if (withCritique) {
                uploadBtn.textContent = '✨ Kritika kérése az LLM-től...';
                critiqueText = await callGeminiCritique(base64Image, file.type || 'image/jpeg');
                incrementUsage();
            }

            // 3. Új rekord hozzáadása a contents/data.json-hoz
            const newArt = {
                id: id,
                title: title,
                imagePath: imagePath,
                imageUrl: imgRes.content.download_url || imagePath,
                mimeType: file.type || 'image/jpeg',
                critique: critiqueText,
                createdAt: new Date().toISOString()
            };

            artworks.unshift(newArt);
            await saveDataJsonToGitHub(`data.json frissítése: ${title}`);

            renderWall();
            closeModal(uploadModal);
        } catch (err) {
            alert('Hiba a feltöltés során: ' + err.message);
        } finally {
            uploadBtn.disabled = false;
            uploadBtn.textContent = originalText;
        }
    };
    reader.readAsDataURL(file);
}

async function saveDataJsonToGitHub(commitMessage) {
    const s = getSettings();
    const dataPath = `${s.contentsDir}/data.json`;
    const currentSha = await getGitHubFileSha(dataPath);
    const jsonBase64 = utf8ToBase64(JSON.stringify(artworks, null, 2));
    const res = await githubPutFile(dataPath, jsonBase64, commitMessage, currentSha);
    dataJsonSha = res.content.sha;
}

// Kép törlése a GitHub-ról
async function deleteArtwork(id) {
    const s = getSettings();
    if (!hasGitHubWriteAccess(s)) {
        alert('A törléshez GitHub token szükséges a ⚙️ Beállításokban.');
        return;
    }
    const art = artworks.find(a => a.id === id);
    if (!art || !confirm(`Biztosan törlöd ezt a rajzot a GitHub contents/ mappából?
(${art.title})`)) return;

    try {
        if (art.imagePath) {
            const sha = await getGitHubFileSha(art.imagePath);
            if (sha) {
                await githubDeleteFile(art.imagePath, sha, `Rajz törlése: ${art.title}`);
            }
        }
        artworks = artworks.filter(a => a.id !== id);
        await saveDataJsonToGitHub(`data.json frissítése törlés után: ${art.title}`);
        renderWall();
        closeModal(detailModal);
    } catch (err) {
        alert('Hiba törlés közben: ' + err.message);
    }
}

// Részletes nézet
function openDetailModal(id) {
    const art = artworks.find(a => a.id === id);
    if (!art) return;

    selectedArtworkId = id;
    document.getElementById('detailImage').src = art.imageUrl;
    document.getElementById('detailTitle').textContent = art.title;

    const critiqueEl = document.getElementById('detailCritique');
    const reqBtn = document.getElementById('detailRequestCritiqueBtn');

    if (art.critique && art.critique.trim() !== '') {
        critiqueEl.textContent = art.critique;
        reqBtn.style.display = 'none';
    } else {
        critiqueEl.textContent = 'Ehhez a rajzhoz még nem lett kritika kérve az LLM-től. Kattints az alábbi gombra az elemzéshez!';
        reqBtn.style.display = 'inline-block';
    }
    openModal(detailModal);
}

// Utólagos kritika kérése meglévő képre + mentés a GitHub contents/data.json-ba
async function requestCritiqueForArtwork(id, buttonEl = null) {
    const s = getSettings();
    const art = artworks.find(a => a.id === id);
    if (!art || (art.critique && art.critique.trim() !== '')) return;

    if (!hasGitHubWriteAccess(s)) {
        alert('A kritika GitHub-ra történő mentéséhez add meg a GitHub tokent a ⚙️ Beállításokban!');
        return;
    }

    const usage = getTodayUsage();
    if (usage.count >= s.dailyLimit) {
        alert(`Elérted a napi API limitet (${s.dailyLimit}/${s.dailyLimit}).`);
        return;
    }

    const originalText = buttonEl ? buttonEl.textContent : '';
    if (buttonEl) {
        buttonEl.disabled = true;
        buttonEl.textContent = '⏳ Elemzés...';
    }

    let critiqueText = '';

    try {
        const imgRes = await fetch(art.imageUrl);
        if (!imgRes.ok) {
            throw new Error(`Nem sikerült betölteni a képet (${imgRes.status})`);
        }
        const blob = await imgRes.blob();
        const base64Image = await blobToBase64(blob);

        critiqueText = await callGeminiCritique(base64Image, art.mimeType || blob.type || 'image/jpeg');
        incrementUsage();
    } catch (err) {
        alert('Hiba a Gemini kritika készítése során: ' + err.message);
        if (buttonEl) {
            buttonEl.disabled = false;
            buttonEl.textContent = originalText;
        }
        return;
    }

    try {
        art.critique = critiqueText;
        await saveDataJsonToGitHub(`AI kritika hozzáadva: ${art.title}`);
        renderWall();
    } catch (err) {
        // Ha a GitHub mentés sikertelen, a böngészőben azért frissítjük, de jelezzük a mentési hibát
        renderWall();
        alert('A kritika elkészült, de a GitHub contents/data.json mentése hibára futott: ' + err.message);
        if (buttonEl) {
            buttonEl.disabled = false;
            buttonEl.textContent = originalText;
        }
    }
}

// Gemini API hívás
async function callGeminiCritique(base64Data, mimeType) {
    const s = getSettings();
    if (!s.geminiApiKey) {
        await new Promise(r => setTimeout(r, 900));
        return '[Mód: Szimuláció – nincs megadva Gemini API kulcs]\n\nEz egy kifejező rajz szép arányérzékkel és jó alapkompozícióval. Érdemes lenne kicsit erősebb kontrasztot vinni az árnyékos részekbe, hogy még inkább kiemelkedjen a fő téma. Így tovább!';
    }

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${s.geminiModel}:generateContent?key=${encodeURIComponent(s.geminiApiKey)}`;
    const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            contents: [{
                parts: [
                    { text: s.critiquePrompt },
                    {
                        inline_data: {
                            mime_type: mimeType,
                            data: base64Data
                        }
                    }
                ]
            }],
            generationConfig: {
                temperature: 0.7,
                maxOutputTokens: 2048
            }
        })
    });

    if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.error?.message || `HTTP hiba: ${response.status}`);
    }

    const data = await response.json();
    const candidate = data.candidates?.[0];
    const parts = candidate?.content?.parts || [];
    const text = parts
        .map(p => (typeof p.text === 'string' ? p.text : ''))
        .join('')
        .trim();

    if (!text) {
        throw new Error('Nem érkezett szöveges válasz az AI-tól.');
    }

    if (candidate?.finishReason && candidate.finishReason !== 'STOP') {
        return `${text}\n\n[Megjegyzés: a válasz befejezési állapota: ${candidate.finishReason}]`;
    }

    return text;
}

function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => {
            const result = typeof reader.result === 'string' ? reader.result : '';
            const base64 = result.includes(',') ? result.split(',')[1] : result;
            resolve(base64);
        };
        reader.onerror = () => reject(reader.error || new Error('Nem sikerült beolvasni a képet.'));
        reader.readAsDataURL(blob);
    });
}

function escapeHtml(str) {
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}
