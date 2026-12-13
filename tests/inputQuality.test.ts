import { describe, expect, it } from "vitest";
import { detectNonProjectInput } from "@/lib/engine/inputQuality";

describe("detectNonProjectInput", () => {
  it("rejects empty strings, <3 word inputs, symbol-heavy strings, and keyboard-mash tokens", () => {
    expect(detectNonProjectInput("").rejected).toBe(true);
    expect(detectNonProjectInput("   \n  ").rejected).toBe(true);
    expect(detectNonProjectInput("Website asap").rejected).toBe(true);
    expect(detectNonProjectInput("123456 7890 !!! ???").rejected).toBe(true);
    expect(detectNonProjectInput("asdf qwer zxcv uiop").rejected).toBe(true);
    expect(detectNonProjectInput("bcdfg hjklm npqrs website").rejected).toBe(true);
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
