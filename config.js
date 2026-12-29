// Konfigurációs fájl a Rajzfal alkalmazáshoz
// FONTOS: Nyilvános GitHub repository esetén NE töltsd fel ide a valódi API kulcsodat vagy GitHub tokenedet!
// Add meg őket az alkalmazáson belüli ⚙️ Beállítások ablakban (ami csak a saját böngésződben tárolódik).

const CONFIG = {
    // --- GOOGLE GEMINI BEÁLLÍTÁSOK ---
    GEMINI_API_KEY: "",
    GEMINI_MODEL: "gemini-2.5-flash",
    DAILY_LIMIT: 15,

    // --- GITHUB TÁROLÁSI BEÁLLÍTÁSOK ---
    // A képek és a kritikák a repository-n belüli "contents" mappába kerülnek (pl. contents/data.json és contents/kepek/...)
    GITHUB_OWNER: "",        // A GitHub felhasználóneved (pl. "kovacsjanos")
    GITHUB_REPO: "",         // A repository neve (pl. "rajzfal")
    GITHUB_BRANCH: "main",   // A branch neve (általában "main")
    GITHUB_TOKEN: "",        // GitHub Personal Access Token (Fine-grained, Contents: Read & Write jog)
    CONTENTS_DIR: "contents",

    // --- AI KRITIKUS PROMPT ---
    CRITIQUE_PROMPT: `Te egy tárgyilagos, támogató, de szakmailag alapos rajztanár és művészetkritikus vagy.
Nézd meg a feltöltött rajzot, és adj róla rövid, lényegretörő, konstruktív kritikát magyar nyelven az alábbi szempontok szerint:
1. Első benyomás és erősségek (mi sikerült különösen jól: kompozíció, hangulat, vonalvezetés, színek).
2. Fejlesztési javaslatok (1-2 konkrét, könnyen kipróbálható tipp a következő rajzhoz).
3. Záró ötlet inspirációnak.

A válaszod legyen közvetlen és inspiráló, maximum 3-4 rövid bekezdés.`
};
