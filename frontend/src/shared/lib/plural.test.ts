import { describe, expect, it } from "vitest";
import { plural } from "./plural";

const duels = (count: number) => plural(count, "дуэль", "дуэли", "дуэлей");

describe("plural", () => {
  it("takes the singular for one", () => {
    expect(duels(1)).toBe("дуэль");
    expect(duels(21)).toBe("дуэль");
  });

  it("takes the second form for two through four", () => {
    expect([2, 3, 4, 22].map(duels)).toEqual(["дуэли", "дуэли", "дуэли", "дуэли"]);
  });

  it("takes the third form from five up", () => {
    expect([0, 5, 9, 25].map(duels)).toEqual(["дуэлей", "дуэлей", "дуэлей", "дуэлей"]);
  });

  it("takes the third form for the teens, whatever they end in", () => {
    // The whole reason the rule is not «look at the last digit»: 11 and 21
    // both end in 1 and take different forms.
    expect([11, 12, 13, 14].map(duels)).toEqual(["дуэлей", "дуэлей", "дуэлей", "дуэлей"]);
  });
});
