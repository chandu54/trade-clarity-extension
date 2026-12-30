import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  getAiAnalysis,
  testConnection,
  PROMPT_TEMPLATES,
  classifySectorsInBulk,
  getSingleStockAnalysis,
  extractResponseText,
  parseAiError,
} from "../ai";
import { clearModelCache, _resetModelRegistryMemoryForTests } from "../modelRegistry";

// Mock fetch
const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

describe("ai service", () => {
  beforeEach(async () => {
    fetchMock.mockReset();
    vi.clearAllMocks();
    localStorage.clear();
    _resetModelRegistryMemoryForTests();
    await clearModelCache();
  });

  describe("classifySectorsInBulk", () => {
    it("should return empty object if apiKey or stocks is missing", async () => {
      const result = await classifySectorsInBulk("", "model", [], "US", []);
      expect(result).toEqual({});
    });

    it("should parse and return the sector mappings from Gemini JSON output", async () => {
      const apiKey = "valid-gemini-api-key-long-enough-39-chars";
      fetchMock.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({
          candidates: [{ content: { parts: [{ text: '{"AAPL": {"sector": "Custom Tech"}}' }] } }]
        })
      });

      const result = await classifySectorsInBulk(
        apiKey,
        "gemini-model",
        [{ symbol: "AAPL", companyName: "Apple Inc." }],
        "US",
        [{ name: "Custom Tech" }]
      );
      expect(result.AAPL?.sector).toBe("Custom Tech");
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining("gemini-model"),
        expect.any(Object)
      );
    });

    it("should parse and normalize multi-thematic vectors with roles and theses", async () => {
      const apiKey = "valid-gemini-api-key-long-enough-39-chars";
      fetchMock.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({
          candidates: [{
            content: {
              parts: [{
                text: JSON.stringify({
                  AVALON: {
                    sector: "Electronics",
                    macroTheme: "AI & Data Centers",
                    thematicVectors: [
                      {
                        theme: "Defense Modernization",
                        role: "component supplier",
                        conviction: "high",
                        thesis: "Manufactures radar PCBs for defense",
                      },
                      {
                        theme: "AI & Computing Infrastructure",
                        role: "enabler",
                        conviction: "high",
                        thesis: "Produces server boards for AI data centers",
                      },
                    ],
                    businessScope: ["PCBs", "Harnesses"],
                    dependentIndustries: ["Defense", "Data Centers"],
                  },
                }),
              }],
            },
          }],
        }),
      });

      const result = await classifySectorsInBulk(
        apiKey,
        "gemini-model",
        [{ symbol: "AVALON", companyName: "Avalon Tech" }],
        "IN",
        []
      );

      expect(result.AVALON?.sector).toBe("Electronics");
      expect(result.AVALON?.macroTheme).toBe("AI & Data Centers");
      expect(result.AVALON?.thematicVectors.length).toBe(2);
      expect(result.AVALON?.thematicVectors[0]).toEqual({
        theme: "Aerospace & Defense",
        subFocus: "",
        role: "Component Supplier",
        conviction: "High",
        thesis: "Manufactures radar PCBs for defense",
      });
      expect(result.AVALON?.thematicVectors[1].role).toBe("Pick-and-Shovel Enabler");
    });

    it("should return empty object if the fetch or parsing fails", async () => {
      const apiKey = "valid-gemini-api-key-long-enough-39-chars";
      fetchMock.mockRejectedValueOnce(new Error("Gemini is offline"));

      const result = await classifySectorsInBulk(
        apiKey,
        "gemini-model",
        [{ symbol: "AAPL", companyName: "Apple Inc." }],
        "US",
        []
      );
      expect(result).toEqual({});
    });

    it("should chunk requests and report progress", async () => {
      const apiKey = "valid-gemini-api-key-long-enough-39-chars";
      fetchMock
        .mockResolvedValueOnce({
          ok: true,
          json: () =>
            Promise.resolve({
              candidates: [
                {
                  content: {
                    parts: [{ text: '{"AAPL": {"sector": "Tech"}}' }],
                  },
                },
              ],
            }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: () =>
            Promise.resolve({
              candidates: [
                {
                  content: {
                    parts: [{ text: '{"MSFT": {"sector": "Software"}}' }],
                  },
                },
              ],
            }),
        });

      const progressCalls = [];
      const result = await classifySectorsInBulk(
        apiKey,
        "gemini-model",
        [
          { symbol: "AAPL", companyName: "Apple Inc." },
          { symbol: "MSFT", companyName: "Microsoft Corp." },
        ],
        "US",
        [],
        null,
        (p) => progressCalls.push(p),
        { chunkSize: 1, pacingDelayMs: 0 },
      );

      expect(result.AAPL?.sector).toBe("Tech");
      expect(result.MSFT?.sector).toBe("Software");
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(progressCalls.length).toBeGreaterThanOrEqual(2);
    });
  });

  describe("getSingleStockAnalysis", () => {
    it("should execute single stock analysis with VIP lane", async () => {
      const apiKey = "valid-gemini-api-key-long-enough-39-chars";
      fetchMock.mockResolvedValueOnce({
        ok: true,
        json: () =>
          Promise.resolve({
            candidates: [
              { content: { parts: [{ text: "### TREND\nBullish" }] } },
            ],
          }),
      });

      const result = await getSingleStockAnalysis(
        apiKey,
        "gemini-2.5-flash",
        { symbol: "RELIANCE", currentPrice: 2950, sector: "Energy" },
        "3mo",
      );

      expect(result?.rawText || result).toBe("### TREND\nBullish");
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining("gemini-2.5-flash"),
        expect.any(Object),
      );
    });
  });



  describe("getAiAnalysis", () => {
    it("should throw error if API key is missing", async () => {
      const weekData = { stocks: { AAPL: { symbol: "AAPL" } } };
      await expect(getAiAnalysis("", "", weekData, {})).rejects.toThrow("API Key is missing");
    });

    it("should return early if no stocks are provided", async () => {
      const apiKey = "valid-gemini-api-key-that-is-long-enough";
      const weekData = { stocks: {} };
      const result = await getAiAnalysis(apiKey, "model", weekData, {});
      expect(result.marketBias).toContain("No stocks found");
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("should handle custom requests correctly", async () => {
      const apiKey = "valid-gemini-api-key-long-enough-39-chars";
      const weekData = { 
        stocks: { AAPL: { symbol: "AAPL" } }
      };

      fetchMock.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({
          candidates: [{ content: { parts: [{ text: "Custom Response" }] } }]
        })
      });

      const result = await getAiAnalysis(apiKey, "model", weekData, {}, "Analyze this", true);
      expect(result.isCustom).toBe(true);
      expect(result.rawText).toBe("Custom Response");
    });
  });

  describe("testConnection", () => {
    it("should call Gemini correctly for testing", async () => {
      const apiKey = "valid-gemini-api-key-long-enough-39-chars";
      fetchMock.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({
          candidates: [{ content: { parts: [{ text: '{"status": "OK"}' }] } }]
        })
      });

      const result = await testConnection(apiKey, "gemini-model");
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining("gemini-model"),
        expect.any(Object)
      );
      expect(result.status).toBe("OK");
    });

    it("should throw error if key is empty", async () => {
      await expect(testConnection("", "model")).rejects.toThrow("API Key is required");
    });
  });

    it("should call Gemini API with correct payload", async () => {
      const apiKey = "valid-gemini-api-key-long-enough-39-chars";
      const model = "gemini-1.5-pro";
      const weekData = { 
        stocks: { AAPL: { symbol: "AAPL", sector: "Tech" } }
      };

      fetchMock.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({
          candidates: [{ content: { parts: [{ text: '{"marketBias": "Positive"}' }] } }]
        })
      });

      const result = await getAiAnalysis(apiKey, model, weekData, {});
      
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining("generativelanguage.googleapis.com"),
        expect.objectContaining({
          method: "POST",
          headers: expect.objectContaining({ "x-goog-api-key": apiKey })
        })
      );
      expect(result.marketBias).toBe("Positive");
    });

  describe("Negative & Error Handling Scenarios", () => {
    const apiKey = "valid-gemini-api-key-long-enough-39-chars";
    const weekData = { 
      stocks: { AAPL: { symbol: "AAPL", sector: "Tech" } }
    };

    it("should throw error when API returns HTTP error status (e.g. 403 Forbidden)", async () => {
      fetchMock.mockResolvedValue({
        ok: false,
        status: 403,
        statusText: "Forbidden",
        json: () => Promise.resolve({
          error: { message: "API key not valid." }
        })
      });

      await expect(getAiAnalysis(apiKey, "gemini-1.5-pro", weekData, {}))
        .rejects.toThrow("API key not valid.");
    });

    it("should throw error when Gemini returns empty parts text", async () => {
      fetchMock.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({
          candidates: [{ content: { parts: [{}] } }]
        })
      });

      await expect(getAiAnalysis(apiKey, "gemini-1.5-pro", weekData, {}))
        .rejects.toThrow("Empty response from Gemini");
    });

    it("should handle request timeout AbortError correctly", async () => {
      const abortError = new Error("The AI request timed out. Please try again.");
      abortError.name = "AbortError";
      fetchMock.mockRejectedValue(abortError);

      await expect(getAiAnalysis(apiKey, "gemini-1.5-pro", weekData, {}))
        .rejects.toThrow("The AI request timed out");
    });

    it("should fall back to next model when primary model times out (AbortError)", async () => {
      const abortError = new Error("Aborted");
      abortError.name = "AbortError";
      fetchMock
        .mockRejectedValueOnce(abortError)
        .mockResolvedValueOnce({
          ok: true,
          json: () => Promise.resolve({
            candidates: [{ content: { parts: [{ text: '{"status": "OK_AFTER_TIMEOUT"}' }] } }]
          })
        });

      const result = await testConnection(apiKey, "gemini-3.8-flash");
      expect(result.status).toBe("OK_AFTER_TIMEOUT");
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(fetchMock.mock.calls[0][0]).toContain("gemini-3.8-flash");
      expect(fetchMock.mock.calls[1][0]).not.toContain("gemini-3.8-flash");
    });

    it("should automatically fall back when primary model is deprecated or unavailable (404)", async () => {
      fetchMock
        .mockResolvedValueOnce({
          ok: false,
          status: 404,
          json: () => Promise.resolve({ error: { message: "models/gemini-old-model is not found" } })
        })
        .mockResolvedValueOnce({
          ok: true,
          json: () => Promise.resolve({
            candidates: [{ content: { parts: [{ text: '{"status": "OK_FROM_FALLBACK"}' }] } }]
          })
        });

      const result = await testConnection(apiKey, "gemini-old-model");
      expect(result.status).toBe("OK_FROM_FALLBACK");
      expect(fetchMock).toHaveBeenNthCalledWith(
        1,
        expect.stringContaining("gemini-old-model"),
        expect.any(Object)
      );
      expect(fetchMock).toHaveBeenNthCalledWith(
        2,
        expect.stringContaining("gemini-2.5-flash"),
        expect.any(Object)
      );
    });

    it("should automatically fall back when model returns 503 high demand", async () => {
      fetchMock
        .mockResolvedValueOnce({
          ok: false,
          status: 503,
          json: () => Promise.resolve({ error: { message: "This model is currently experiencing high demand." } })
        })
        .mockResolvedValueOnce({
          ok: true,
          json: () => Promise.resolve({
            candidates: [{ content: { parts: [{ text: '{"status": "OK_FROM_503_FALLBACK"}' }] } }]
          })
        });

      const result = await testConnection(apiKey, "gemini-2.5-flash");
      expect(result.status).toBe("OK_FROM_503_FALLBACK");
      expect(fetchMock).toHaveBeenNthCalledWith(
        1,
        expect.stringContaining("gemini-2.5-flash"),
        expect.any(Object)
      );
      expect(fetchMock).toHaveBeenNthCalledWith(
        2,
        expect.stringContaining("gemini-3.8-flash"),
        expect.any(Object)
      );
    });

    it("should throw RESOURCE_EXHAUSTED without model fallback when 429 quota error occurs", async () => {
      fetchMock.mockResolvedValueOnce({
        ok: false,
        status: 429,
        json: () => Promise.resolve({ error: { message: "RESOURCE_EXHAUSTED: Quota limit reached" } })
      });

      await expect(testConnection(apiKey, "gemini-2.5-flash")).rejects.toThrow("RESOURCE_EXHAUSTED");
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("should fall back on 429 with limit: 0 (model unavailable on free tier)", async () => {
      fetchMock
        .mockResolvedValueOnce({
          ok: false,
          status: 429,
          json: () =>
            Promise.resolve({
              error: {
                message:
                  "Quota exceeded for metric: generate_content_free_tier_requests, limit: 0, model: gemini-4-carbon",
              },
            }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: () =>
            Promise.resolve({
              candidates: [{ content: { parts: [{ text: '{"status": "OK_FREE_TIER"}' }] } }],
            }),
        });

      const result = await testConnection(apiKey, "gemini-4-carbon");
      expect(result.status).toBe("OK_FREE_TIER");
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("should follow Google's suggested replacement model on 404", async () => {
      fetchMock
        .mockResolvedValueOnce({
          ok: false,
          status: 404,
          json: () =>
            Promise.resolve({
              error: {
                message:
                  "This model models/gemini-4-argon is no longer available to new users. Please update your code to use models/gemini-4-carbon for the latest features.",
              },
            }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: () =>
            Promise.resolve({
              candidates: [{ content: { parts: [{ text: '{"status": "OK_SUCCESSOR"}' }] } }],
            }),
        });

      const result = await testConnection(apiKey, "gemini-4-argon");
      expect(result.status).toBe("OK_SUCCESSOR");
      expect(fetchMock.mock.calls[1][0]).toContain("gemini-4-carbon");
    });

    it("should fall back to next model when INVALID_JSON_RESPONSE occurs", async () => {
      fetchMock
        .mockResolvedValueOnce({
          ok: true,
          json: () =>
            Promise.resolve({
              candidates: [{ content: { parts: [{ text: "Sorry, not valid JSON output." }] } }],
            }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: () =>
            Promise.resolve({
              candidates: [{ content: { parts: [{ text: '{"status": "OK_JSON_FALLBACK"}' }] } }],
            }),
        });

      const result = await testConnection(apiKey, "gemini-3.1-flash-lite");
      expect(result.status).toBe("OK_JSON_FALLBACK");
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("should exclude thought:true parts in extractResponseText", () => {
      const text = extractResponseText({
        candidates: [{
          content: {
            parts: [
              { text: "internal reasoning...", thought: true },
              { text: '{"status": "OK"}' },
            ],
          },
        }],
      });
      expect(text).toBe('{"status": "OK"}');
    });

    it("should classify 400 payload errors separately from 401/403 API key errors", () => {
      expect(parseAiError("401 Unauthorized").type).toBe("INVALID_KEY");
      expect(parseAiError("403 Forbidden").type).toBe("INVALID_KEY");
      expect(parseAiError("404 models/gemini-old is not found").type).toBe("MODEL_UNAVAILABLE");
      expect(parseAiError("400 INVALID_ARGUMENT: unknown field thinking_budget").type).toBe("INVALID_REQUEST");
    });

    it("should send API key via x-goog-api-key header and not in URL query string", async () => {
      fetchMock.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({
          candidates: [{ content: { parts: [{ text: '{"status": "OK"}' }] } }]
        })
      });

      await testConnection(apiKey, "gemini-2.5-flash");
      expect(fetchMock.mock.calls[0][0]).not.toContain("key=");
      expect(fetchMock.mock.calls[0][1].headers["x-goog-api-key"]).toBe(apiKey);
    });
  });
});

