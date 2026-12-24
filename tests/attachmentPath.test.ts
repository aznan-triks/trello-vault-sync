import { describe, expect, test } from "vitest";
import { planCardAttachmentPaths, resolveAttachmentPath } from "../src/core/attachmentPath";

describe("resolveAttachmentPath", () => {
	test("note-folder mode: joins the note's own folder", () => {
		const result = resolveAttachmentPath("photo.jpg", {
			destination: "note-folder",
			noteFolder: "WoT/85_Idées",
			globalFolder: "",
		});
		expect(result).toEqual({ ok: true, path: "WoT/85_Idées/photo.jpg" });
	});

	test("note-folder mode: a root-level note has no folder prefix", () => {
		const result = resolveAttachmentPath("photo.jpg", { destination: "note-folder", noteFolder: "", globalFolder: "" });
		expect(result).toEqual({ ok: true, path: "photo.jpg" });
	});

	test("global-folder mode: joins the configured global folder", () => {
		const result = resolveAttachmentPath("photo.jpg", {
			destination: "global-folder",
			noteFolder: "WoT/85_Idées",
			globalFolder: "Attachments",
		});
		expect(result).toEqual({ ok: true, path: "Attachments/photo.jpg" });
	});

	test("global-folder mode with an empty folder refuses instead of writing to the vault root", () => {
		const result = resolveAttachmentPath("photo.jpg", { destination: "global-folder", noteFolder: "x", globalFolder: "" });
		expect(result).toEqual({ ok: false, reason: "Attachment download folder is not set." });
	});

	test("global-folder mode with a blank (whitespace-only) folder also refuses", () => {
		const result = resolveAttachmentPath("photo.jpg", { destination: "global-folder", noteFolder: "x", globalFolder: "   " });
		expect(result.ok).toBe(false);
	});

	test("sanitizes a name containing forbidden characters, never escaping the target folder", () => {
		const result = resolveAttachmentPath("../../etc/passwd:1.jpg", {
			destination: "note-folder",
			noteFolder: "Attachments",
			globalFolder: "",
		});
		expect(result.ok).toBe(true);
		if (result.ok) {
			// Exactly one "/" — the folder join itself — proves the sanitized name
			// carries no path separator of its own, so it can't escape the folder.
			expect(result.path.split("/")).toHaveLength(2);
			expect(result.path.startsWith("Attachments/")).toBe(true);
			expect(result.path).not.toContain(":");
		}
	});

	test("sanitizes a reserved Windows device base name", () => {
		const result = resolveAttachmentPath("CON", { destination: "note-folder", noteFolder: "Attachments", globalFolder: "" });
		expect(result).toEqual({ ok: true, path: "Attachments/_CON" });
	});
});

describe("planCardAttachmentPaths", () => {
	const dest = { destination: "global-folder" as const, noteFolder: "", globalFolder: "Attachments" };

	test("keeps unique upload names unchanged and skips non-upload links", () => {
		const planned = planCardAttachmentPaths(
			[
				{ id: "a1", name: "photo.jpg", isUpload: true },
				{ id: "a2", name: "link.jpg", isUpload: false },
				{ id: "a3", name: "notes.pdf", isUpload: true },
			],
			dest,
		);
		expect(planned.get("a1")).toEqual({ ok: true, path: "Attachments/photo.jpg" });
		expect(planned.has("a2")).toBe(false);
		expect(planned.get("a3")).toEqual({ ok: true, path: "Attachments/notes.pdf" });
	});

	test("adds case-insensitive suffixes preserving extensions for duplicate uploads on the same card", () => {
		const planned = planCardAttachmentPaths(
			[
				{ id: "a1", name: "image.png", isUpload: true },
				{ id: "a2", name: "Image.png", isUpload: true },
				{ id: "a3", name: "IMAGE.png", isUpload: true },
			],
			dest,
		);
		expect(planned.get("a1")).toEqual({ ok: true, path: "Attachments/image.png" });
		expect(planned.get("a2")).toEqual({ ok: true, path: "Attachments/Image (2).png" });
		expect(planned.get("a3")).toEqual({ ok: true, path: "Attachments/IMAGE (3).png" });
	});

	test("keeps leading-dot dotfiles intact when suffixing duplicates", () => {
		const planned = planCardAttachmentPaths(
			[
				{ id: "a1", name: ".env", isUpload: true },
				{ id: "a2", name: ".env", isUpload: true },
			],
			{ destination: "note-folder", noteFolder: "", globalFolder: "" },
		);
		expect(planned.get("a1")).toEqual({ ok: true, path: ".env" });
		expect(planned.get("a2")).toEqual({ ok: true, path: ".env (2)" });
	});

	test("records error results when global-folder is empty", () => {
		const planned = planCardAttachmentPaths(
			[{ id: "a1", name: "file.txt", isUpload: true }],
			{ destination: "global-folder", noteFolder: "x", globalFolder: "" },
		);
		expect(planned.get("a1")).toEqual({ ok: false, reason: "Attachment download folder is not set." });
	});
});
