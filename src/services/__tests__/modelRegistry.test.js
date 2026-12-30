import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  computeKeyFingerprint,
  normalizeGeminiModel,
  rankModelsForTier,
  listLiveGeminiModels,
  getCandidateModelsForTier,
  markModelCooldown,
  recordModelOutcome,
  computeHealthScore,
  clearModelCache,
  _resetModelRegistryMemoryForTests,
} from "../modelRegistry";
import { CONFIG } from "../../constants/config";

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

const VALID_KEY_1 = "AIzaSyTestKeyOne12345678901234567890123";
const VALID_KEY_2 = "AIzaSyTestKeyTwo98765432109876543210987";

describe("modelRegistry", () => {
  beforeEach(async () => {
    fetchMock.mockReset();
    localStorage.clear();
    _resetModelRegistryMemoryForTests();
    await clearModelCache();
  });

  it("computes deterministic non-empty fingerprints without exposing raw key", () => {
    const fp1 = computeKeyFingerprint(VALID_KEY_1);
    const fp2 = computeKeyFingerprint(VALID_KEY_2);
    expect(fp1).toBeTruthy();
    expect(fp1).not.toBe(VALID_KEY_1);
    expect(fp1).not.toBe(fp2);
  });

  it("filters non-text models while keeping unknown Gemini naming families", () => {
    expect(
      normalizeGeminiModel({
        name: "models/text-embedding-004",
        supportedGenerationMethods: ["embedContent"],
      }),
    ).toBeNull();
    expect(
      normalizeGeminiModel({
        name: "models/gemini-2.5-flash-tts",
        supportedGenerationMethods: ["generateContent"],
      }),
    ).toBeNull();
    expect(
      normalizeGeminiModel({
        name: "models/gemini-2.5-flash-image",
        displayName: "Nano Banana",
        supportedGenerationMethods: ["generateContent"],
      }),
    ).toBeNull();
    expect(
      normalizeGeminiModel({
        name: "models/gemini-3-pro-preview-img",
        displayName: "Nano Banana Pro",
        supportedGenerationMethods: ["generateContent"],
      }),
    ).toBeNull();
    expect(
      normalizeGeminiModel({
        name: "models/gemini-3.5-transcribe",
        displayName: "Gemini 3.5 Transcribe",
        supportedGenerationMethods: ["generateContent"],
      }),
    ).toBeNull();
    expect(
      normalizeGeminiModel({
        name: "models/gemini-next-gen-codename",
        displayName: "Next Gen Visual",
        description: "Fast image generation model for creative workflows.",
        supportedGenerationMethods: ["generateContent"],
      }),
    ).toBeNull();
    expect(
      normalizeGeminiModel({
        name: "models/gemini-helium-v1",
        displayName: "Gemini Helium",
        supportedGenerationMethods: ["generateContent"],
      }),
    ).toMatchObject({
      id: "gemini-helium-v1",
      family: "other",
      stability: "stable",
      version: [0, 0, 0],
    });
  });

  it("ranks stable flash above preview and excludes experimental from auto routing", () => {
    const models = [
      normalizeGeminiModel({
        name: "models/gemini-3.0-flash-exp",
        supportedGenerationMethods: ["generateContent"],
      }),
      normalizeGeminiModel({
        name: "models/gemini-3.0-flash-preview",
        supportedGenerationMethods: ["generateContent"],
      }),
      normalizeGeminiModel({
        name: "models/gemini-2.5-pro",
        supportedGenerationMethods: ["generateContent"],
      }),
      normalizeGeminiModel({
        name: "models/gemini-2.5-flash",
        supportedGenerationMethods: ["generateContent"],
      }),
      normalizeGeminiModel({
        name: "models/gemini-flash-latest",
        supportedGenerationMethods: ["generateContent"],
      }),
    ];

    const fastRanked = rankModelsForTier(models, "fast-json");
    expect(fastRanked.map((m) => m.id)).toEqual([
      "gemini-2.5-flash",
      "gemini-2.5-pro",
      "gemini-3.0-flash-preview",
      "gemini-flash-latest",
    ]);

    const reasoningPro = rankModelsForTier(models, "reasoning-text", {
      preferPro: true,
    });
    expect(reasoningPro[0].id).toBe("gemini-2.5-pro");
  });

  it("excludes omni and pre-2.0 legacy models from Auto mode ranking", () => {
    const models = [
      normalizeGeminiModel({
        name: "models/gemini-omni-1.1-flash",
        displayName: "Gemini Omni 1.1 Flash",
        supportedGenerationMethods: ["generateContent"],
      }),
      normalizeGeminiModel({
        name: "models/gemini-1.5-flash",
        displayName: "Gemini 1.5 Flash",
        supportedGenerationMethods: ["generateContent"],
      }),
      normalizeGeminiModel({
        name: "models/gemini-2.5-flash",
        displayName: "Gemini 2.5 Flash",
        supportedGenerationMethods: ["generateContent"],
      }),
    ];

    expect(models[0].version).toEqual([1, 1, 0]);
    const ranked = rankModelsForTier(models, "fast-json");
    expect(ranked.map((m) => m.id)).toEqual(["gemini-2.5-flash"]);
  });

  it("paginates nextPageToken and caches results with single-flight coalescing", async () => {
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: () =>
          Promise.resolve({
            models: [
              {
                name: "models/gemini-2.5-flash",
                displayName: "Gemini 2.5 Flash",
                supportedGenerationMethods: ["generateContent"],
              },
            ],
            nextPageToken: "page2",
          }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: () =>
          Promise.resolve({
            models: [
              {
                name: "models/gemini-2.5-pro",
                displayName: "Gemini 2.5 Pro",
                supportedGenerationMethods: ["generateContent"],
              },
            ],
          }),
      });

    const [first, second] = await Promise.all([
      listLiveGeminiModels(VALID_KEY_1),
      listLiveGeminiModels(VALID_KEY_1),
    ]);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(first.map((m) => m.id)).toEqual(["gemini-2.5-flash", "gemini-2.5-pro"]);
    expect(second.map((m) => m.id)).toEqual(["gemini-2.5-flash", "gemini-2.5-pro"]);
    // Uses x-goog-api-key header (not ?key= query string)
    expect(fetchMock.mock.calls[0][0]).not.toContain("key=");
    expect(fetchMock.mock.calls[0][1].headers["x-goog-api-key"]).toBe(VALID_KEY_1);

    // Subsequent call reads from cache
    const cached = await listLiveGeminiModels(VALID_KEY_1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(cached.length).toBe(2);
  });

  it("invalidates cache when API key changes", async () => {
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: () =>
          Promise.resolve({
            models: [
              {
                name: "models/gemini-2.5-flash",
                supportedGenerationMethods: ["generateContent"],
              },
            ],
          }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: () =>
          Promise.resolve({
            models: [
              {
                name: "models/gemini-3.0-flash",
                supportedGenerationMethods: ["generateContent"],
              },
            ],
          }),
      });

    await listLiveGeminiModels(VALID_KEY_1);
    const secondKeyModels = await listLiveGeminiModels(VALID_KEY_2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(secondKeyModels[0].id).toBe("gemini-3.0-flash");
  });

  it("applies cooldowns and relaxes them if every candidate is cooled down", async () => {
    await markModelCooldown("gemini-2.5-flash", "404");

    const candidates = await getCandidateModelsForTier("fast-json", {
      apiKey: VALID_KEY_1,
      userModel: "gemini-2.5-flash",
      allowNetworkDiscovery: false,
    });
    expect(candidates[0]).not.toBe("gemini-2.5-flash");

    for (const seed of CONFIG.FALLBACK_MODELS) {
      await markModelCooldown(seed, "404");
    }
    const relaxed = await getCandidateModelsForTier("fast-json", {
      apiKey: VALID_KEY_1,
      userModel: "gemini-2.5-flash",
      allowNetworkDiscovery: false,
    });
    expect(relaxed.length).toBeGreaterThan(0);
  });

  it("falls back to CONFIG.FALLBACK_MODELS when offline", async () => {
    fetchMock.mockRejectedValueOnce(new Error("Network down"));
    const candidates = await getCandidateModelsForTier("fast-json", {
      apiKey: VALID_KEY_1,
      userModel: "auto",
    });
    expect(candidates).toEqual(CONFIG.FALLBACK_MODELS);
  });

  it("tracks runtime health scores and demotes failing or slow models automatically", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: () =>
        Promise.resolve({
          models: [
            {
              name: "models/gemini-3.8-flash",
              displayName: "Gemini 3.8 Flash",
              supportedGenerationMethods: ["generateContent"],
            },
            {
              name: "models/gemini-2.5-flash",
              displayName: "Gemini 2.5 Flash",
              supportedGenerationMethods: ["generateContent"],
            },
          ],
        }),
    });

    await listLiveGeminiModels(VALID_KEY_1);
    await recordModelOutcome("gemini-3.8-flash", { ok: false, status: 408, tier: "fast-json" });
    await recordModelOutcome("gemini-2.5-flash", {
      ok: true,
      latencyMs: 2400,
      status: 200,
      tier: "fast-json",
    });

    expect(
      computeHealthScore({ successCount: 1, failureCount: 0, avgLatencyMs: 2400 }),
    ).toBeGreaterThan(
      computeHealthScore({ successCount: 0, failureCount: 1, avgLatencyMs: 0 }),
    );

    const candidates = await getCandidateModelsForTier("fast-json", {
      apiKey: VALID_KEY_1,
      userModel: "auto",
    });
    expect(candidates[0]).toBe("gemini-2.5-flash");
  });
});
