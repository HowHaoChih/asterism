import { describe, expect, it } from "vitest";
import { parseGitHubRepoInput } from "../src/lib/repoUrlParser";

describe("repoUrlParser — accepted formats", () => {
  it("parses a bare owner/repo input", () => {
    const repo = parseGitHubRepoInput("vercel/next.js");
    expect(repo).not.toBeNull();
    expect(repo?.owner).toBe("vercel");
    expect(repo?.repo).toBe("next.js");
    expect(repo?.fullName).toBe("vercel/next.js");
    expect(repo?.normalizedUrl).toBe("https://github.com/vercel/next.js");
    expect(repo?.sourceInput).toBe("vercel/next.js");
  });

  it("parses https, http and www.github.com URLs", () => {
    expect(parseGitHubRepoInput("https://github.com/sveltejs/svelte")?.fullName).toBe(
      "sveltejs/svelte",
    );
    expect(parseGitHubRepoInput("http://github.com/sveltejs/svelte")?.fullName).toBe(
      "sveltejs/svelte",
    );
    expect(parseGitHubRepoInput("https://www.github.com/sveltejs/svelte")?.fullName).toBe(
      "sveltejs/svelte",
    );
  });

  it("strips a trailing .git suffix", () => {
    expect(parseGitHubRepoInput("https://github.com/owner/repo.git")?.repo).toBe("repo");
    expect(parseGitHubRepoInput("git@github.com:owner/repo.git")?.repo).toBe("repo");
  });

  it("ignores trailing slashes and deep sub paths", () => {
    expect(parseGitHubRepoInput("https://github.com/owner/repo/")?.fullName).toBe(
      "owner/repo",
    );
    expect(parseGitHubRepoInput("https://github.com/owner/repo/tree/main/src")?.fullName).toBe(
      "owner/repo",
    );
    expect(
      parseGitHubRepoInput("https://github.com/owner/repo/blob/main/README.md")?.fullName,
    ).toBe("owner/repo");
    expect(parseGitHubRepoInput("https://github.com/owner/repo/issues/12")?.fullName).toBe(
      "owner/repo",
    );
    expect(parseGitHubRepoInput("https://github.com/owner/repo/releases")?.fullName).toBe(
      "owner/repo",
    );
    expect(parseGitHubRepoInput("https://github.com/owner/repo/pull/5")?.fullName).toBe(
      "owner/repo",
    );
  });

  it("ignores query strings and hashes", () => {
    expect(
      parseGitHubRepoInput("https://github.com/owner/repo?tab=readme-ov-file")?.fullName,
    ).toBe("owner/repo");
    expect(parseGitHubRepoInput("https://github.com/owner/repo#installation")?.fullName).toBe(
      "owner/repo",
    );
  });

  it("parses scp-like SSH remotes", () => {
    expect(parseGitHubRepoInput("git@github.com:owner/repo")?.fullName).toBe("owner/repo");
    expect(parseGitHubRepoInput("git@github.com:owner/repo.git")?.normalizedUrl).toBe(
      "https://github.com/owner/repo",
    );
  });

  it("parses Markdown links and keeps the original source input", () => {
    const repo = parseGitHubRepoInput("[Next.js](https://github.com/vercel/next.js)");
    expect(repo?.fullName).toBe("vercel/next.js");
    expect(repo?.sourceInput).toBe("[Next.js](https://github.com/vercel/next.js)");
  });
});

describe("repoUrlParser — security", () => {
  it("rejects unsafe schemes", () => {
    for (const input of [
      "javascript:alert(1)",
      "javascript:alert(1)//github.com/owner/repo",
      "data:text/html;base64,PHNjcmlwdD4=",
      "file:///C:/Windows/System32/config",
      "ftp://github.com/owner/repo",
      "ssh://git@github.com/owner/repo",
    ]) {
      expect(parseGitHubRepoInput(input)).toBeNull();
    }
  });

  it("rejects look-alike hosts and non-github hosts", () => {
    for (const input of [
      "https://github.com.evil.com/owner/repo",
      "https://evilgithub.com/owner/repo",
      "https://gitlab.com/owner/repo",
      "https://127.0.0.1/owner/repo",
      "https://localhost/owner/repo",
      "https://api.github.com/owner/repo",
    ]) {
      expect(parseGitHubRepoInput(input)).toBeNull();
    }
  });

  it("rejects URLs carrying credentials or an explicit port", () => {
    expect(parseGitHubRepoInput("https://evil.com@github.com/owner/repo")).toBeNull();
    expect(parseGitHubRepoInput("https://github.com:8443/owner/repo")).toBeNull();
  });

  it("rejects reserved GitHub routes used as an owner", () => {
    for (const input of [
      "https://github.com/settings/profile",
      "https://github.com/orgs/acme",
      "https://github.com/topics/rust",
      "https://github.com/trending",
      "https://github.com/explore",
      "https://github.com/notifications",
      "https://github.com/marketplace",
      "https://github.com/sponsors",
      "https://github.com/login",
      "https://github.com/signup",
      "https://github.com/new",
      "https://github.com/features",
      "https://github.com/pricing",
      "https://github.com/about",
      "https://github.com/security",
    ]) {
      expect(parseGitHubRepoInput(input)).toBeNull();
    }
  });

  it("rejects path traversal and malformed owner/repo names", () => {
    for (const input of [
      "owner/../etc",
      "owner/..",
      "../owner/repo",
      "owner/repo/../../evil",
      "own--er/repo",
      "-owner/repo",
      "owner-/repo",
      "owner name/repo",
      "owner/repo name",
      "owner",
      "owner/repo/extra/segments",
      "owner/.git",
    ]) {
      expect(parseGitHubRepoInput(input)).toBeNull();
    }
  });
});
