// {{TITLE}} store.
import { beforeEach, describe, expect, it } from "vitest";
import { use{{Feature}} } from "./store.js";

describe("{{feature}} store", () => {
  beforeEach(() => use{{Feature}}.setState({ items: [] }));
  it("adds and removes items", () => {
    use{{Feature}}.getState().add("a");
    const [item] = use{{Feature}}.getState().items;
    expect(item.text).toBe("a");
    use{{Feature}}.getState().remove(item.id);
    expect(use{{Feature}}.getState().items).toEqual([]);
  });
});
