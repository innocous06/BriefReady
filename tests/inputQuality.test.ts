import { describe, expect, it } from "vitest";
import { detectNonProjectInput } from "@/lib/engine/inputQuality";

describe("detectNonProjectInput", () => {
  it("rejects empty strings, <3 word inputs, symbol-heavy strings, and keyboard-mash tokens", () => {
    const empty = detectNonProjectInput("");
    expect(empty.rejected).toBe(true);
    expect(empty.reason).toMatch(/paste a client request/i);

    const blank = detectNonProjectInput("   \n  ");
    expect(blank.rejected).toBe(true);
    expect(blank.reason).toMatch(/paste a client request/i);

    const twoWords = detectNonProjectInput("Website asap");
    expect(twoWords.rejected).toBe(true);
    expect(twoWords.reason).toMatch(/3 words/i);

    const symbols = detectNonProjectInput("123456 7890 !!! ???");
    expect(symbols.rejected).toBe(true);
    expect(symbols.reason).toMatch(/50% alphabetic/i);

    const mash1 = detectNonProjectInput("asdf qwer zxcv uiop");
    expect(mash1.rejected).toBe(true);
    expect(mash1.reason).toMatch(/keyboard-mash|nonsensical/i);

    const mash2 = detectNonProjectInput("bcdfg hjklm npqrs website");
    expect(mash2.rejected).toBe(true);
    expect(mash2.reason).toMatch(/keyboard-mash|nonsensical/i);
  });

  it("accepts short valid client requests and legitimate technical acronyms", () => {
    expect(detectNonProjectInput("Need a website soon.").rejected).toBe(false);
    expect(detectNonProjectInput("Need CMS, DNS, QA setup").rejected).toBe(false);
    expect(
      detectNonProjectInput(
        "Need 3 pages for [EMAIL_1] at [URL_1] tomorrow."
      ).rejected
    ).toBe(false);
  });
});
