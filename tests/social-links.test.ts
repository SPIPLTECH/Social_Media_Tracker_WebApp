import { describe, expect, it } from "vitest";
import { normalizeFacebookLink as fb, normalizeInstagramLink as ig } from "@/lib/social-links";

describe("normalizeFacebookLink", () => {
  it("accepts a vanity profile URL and strips trailing slash / params", () => {
    const r = fb("https://www.facebook.com/fccecomputer/?ref=abc");
    expect(r).toMatchObject({ status: "VALID", url: "https://www.facebook.com/fccecomputer", handle: "fccecomputer", dedupeKey: "fb:user:fccecomputer" });
    expect(r.issues).toContain("TRACKING_PARAMS_REMOVED");
  });

  it("keeps only the id on profile.php links and drops a trailing #", () => {
    const r = fb("https://www.facebook.com/profile.php?id=100065106176845#");
    expect(r).toMatchObject({ status: "VALID", url: "https://www.facebook.com/profile.php?id=100065106176845", dedupeKey: "fb:id:100065106176845" });
  });

  it("handles values with trailing newlines", () => {
    expect(fb("https://www.facebook.com/profile.php?id=100063872507262\n").status).toBe("VALID");
  });

  it("accepts share links (the Page is found automatically) and keeps their case-sensitive code", () => {
    const r = fb("https://www.facebook.com/share/1AJ9YkMde2/?mibextid=wwXIfr");
    expect(r.status).toBe("VALID");
    expect(r.issues).toContain("SHARE_LINK");
    expect(r.url).toBe("https://www.facebook.com/share/1AJ9YkMde2/");
    expect(r.dedupeKey).toBe("fb:share:share/1AJ9YkMde2");
  });

  it("identifies reel/video share links as content, not profiles", () => {
    expect(fb("https://www.facebook.com/share/r/1KT8W1taa2/").issues).toEqual(expect.arrayContaining(["SHARE_LINK", "POST_OR_REEL_LINK"]));
    expect(fb("https://www.facebook.com/share/v/17wfHHC2of/").issues).toContain("POST_OR_REEL_LINK");
    expect(fb("https://www.facebook.com/somepage/posts/12345").issues).toContain("POST_OR_REEL_LINK");
  });

  it("uses the first of multiple links and records the rest", () => {
    const r = fb("https://www.facebook.com/infosyscomputer\nhttps://www.facebook.com/manoj.ingole.2025");
    expect(r.status).toBe("NEEDS_REVIEW");
    expect(r.url).toBe("https://www.facebook.com/infosyscomputer");
    expect(r.alternateUrls).toEqual(["https://www.facebook.com/manoj.ingole.2025"]);
    expect(r.issues).toContain("MULTIPLE_LINKS");
  });

  it("rejects emails, plain names and placeholders", () => {
    expect(fb("yashbalpande@gmail.com")).toMatchObject({ status: "INVALID", url: null, issues: ["EMAIL_ADDRESS"] });
    expect(fb("Pronet Computer Institute")).toMatchObject({ status: "INVALID", issues: ["PLAIN_TEXT"] });
    expect(fb("No")).toMatchObject({ status: "MISSING", issues: ["PLACEHOLDER"] });
    expect(fb("")).toMatchObject({ status: "MISSING", issues: ["MISSING"] });
    expect(fb(null)).toMatchObject({ status: "MISSING", raw: null });
  });

  it("treats a bare username as unconfirmed", () => {
    expect(fb("shivkrupacomputerss9")).toMatchObject({ status: "NEEDS_REVIEW", url: "https://www.facebook.com/shivkrupacomputerss9", issues: ["USERNAME_ONLY_UNCONFIRMED"] });
  });

  it("rejects links to other platforms", () => {
    expect(fb("https://www.instagram.com/someone/")).toMatchObject({ status: "INVALID", issues: ["WRONG_PLATFORM"] });
  });

  it("accepts URLs without scheme and m./web. hosts", () => {
    expect(fb("facebook.com/hitech1999").url).toBe("https://www.facebook.com/hitech1999");
    expect(fb("https://m.facebook.com/hitech1999").url).toBe("https://www.facebook.com/hitech1999");
  });

  it("dedupes vanity names case-insensitively", () => {
    expect(fb("https://www.facebook.com/Saitechnicalbutibori").dedupeKey).toBe(fb("https://facebook.com/saitechnicalbutibori/").dedupeKey);
  });
});

describe("normalizeInstagramLink", () => {
  it("accepts profile URLs and strips tracking params", () => {
    const r = ig("https://www.instagram.com/planet_it.in?utm_source=qr&evlk=ZHFqNXI4cnl3dnJh");
    expect(r).toMatchObject({ status: "VALID", url: "https://www.instagram.com/planet_it.in/", handle: "planet_it.in", dedupeKey: "ig:user:planet_it.in" });
  });

  it("converts bare usernames (with or without @)", () => {
    expect(ig("kelwadkarrupesh")).toMatchObject({ status: "VALID", url: "https://www.instagram.com/kelwadkarrupesh/", issues: ["USERNAME_ONLY"] });
    expect(ig("@shivkrupacomputersmkcl3883").handle).toBe("shivkrupacomputersmkcl3883");
    expect(ig("icitcomputers ").handle).toBe("icitcomputers");
  });

  it("extracts the handle from Instagram's invite share text", () => {
    const text =
      "I'm on Instagram as @idealacademycomp. Install the app to follow my photos and videos. https://www.instagram.com/invites/contact/?utm_source=ig_contact_invite&utm_medium=copy_link&utm_content=6fgj2wf";
    expect(ig(text)).toMatchObject({ status: "VALID", handle: "idealacademycomp", issues: ["HANDLE_FROM_TEXT"] });
  });

  it("rejects an invite link with no handle", () => {
    expect(ig("https://www.instagram.com/invites/contact/?utm_source=ig_contact_invite&utm_content=cfjn8zi")).toMatchObject({ status: "INVALID", issues: ["INVITE_LINK"] });
  });

  it("flags reel and post links", () => {
    const r = ig("https://www.instagram.com/reel/Dg7wS5ZhWHt/?fqnt=MWo3dHQ0MWVtcmZyNw==");
    expect(r.status).toBe("NEEDS_REVIEW");
    expect(r.url).toBe("https://www.instagram.com/reel/Dg7wS5ZhWHt/");
    expect(r.issues).toContain("POST_OR_REEL_LINK");
    expect(ig("https://instagram.com/p/ABC123/").issues).toContain("POST_OR_REEL_LINK");
  });

  it("rejects numeric values, emails and wrong platforms", () => {
    expect(ig("14.210335")).toMatchObject({ status: "INVALID", issues: ["NOT_A_PROFILE"] });
    expect(ig("yashbalpande@gmail.com").status).toBe("INVALID");
    expect(ig("https://www.facebook.com/page").issues).toEqual(["WRONG_PLATFORM"]);
  });
});
