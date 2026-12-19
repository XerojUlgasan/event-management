import { z } from "zod";
import {
  CATALOG_COLUMNS,
  LEGACY_CATALOG_COLUMNS,
  MAX_CATALOG_SECTIONS,
  MAX_CATALOG_WIDGETS,
  MAX_WIDGET_MARKDOWN_LENGTH,
} from "@event-management/contracts/catalog";
import {
  MAX_CATALOG_TEXT_LENGTH,
  MAX_CATALOG_WIDGET_ROWS,
  MAX_CATALOG_WIDGET_Y,
} from "@event-management/contracts/limits/catalog";

import { includedServiceTermsSchema } from "@event-management/contracts/catalog-service-terms";

const text = z.string().trim().max(MAX_CATALOG_TEXT_LENGTH);

export const sampleCatalogPhotoPaths: readonly string[] = [
  "/images/wedding.jpg",
  "/images/dinner.jpg",
  "/images/dessert.jpg",
  "/images/hero.jpg",
  "/images/catalog-greenery.jpg",
  "/images/catalog-birthday.jpg",
  "/images/catalog-conference.jpg",
  "/images/catalog-dj.jpg",
  "/images/catalog-coastal.jpg",
  "/images/catalog-ballroom.jpg",
];

const sampleImages = new Set(sampleCatalogPhotoPaths);

function createMediaSchema(allowMissingUploadId: boolean) {
  return z
    .object({
      id: z.string().uuid().optional(),
      kind: z.enum(["image", "video"]),
      source: z.enum(["upload", "sample"]),
      url: z.string().max(2048),
      mimeType: z.string().max(100).optional(),
    })
    .strict()
    .superRefine((media, ctx) => {
      if (media.source === "upload" && !media.id && !allowMissingUploadId)
        ctx.addIssue({
          code: "custom",
          message: "Choose an uploaded file",
          path: ["id"],
        });

      if (
        media.source === "sample" &&
        (media.kind !== "image" || !sampleImages.has(media.url))
      )
        ctx.addIssue({
          code: "custom",
          message: "Unknown sample photo",
          path: ["url"],
        });
    });
}

export const mediaSchema = createMediaSchema(false);

const sectionColumnsSchema = z.literal(CATALOG_COLUMNS).optional();

function validateSectionLayout(
  section: {
    columns?: typeof CATALOG_COLUMNS;
    widgets: Array<{ x: number; w: number }>;
  },
  ctx: z.RefinementCtx,
) {
  const columnCount = section.columns ?? LEGACY_CATALOG_COLUMNS;

  section.widgets.forEach((widget, index) => {
    if (widget.x + widget.w > columnCount)
      ctx.addIssue({
        code: "custom",
        message: "Widget exceeds the page width",
        path: ["widgets", index, "w"],
      });
  });
}

function createWidgetSchema(pendingWidgetIds?: ReadonlySet<string>) {
  return z
    .object({
      id: z.string().uuid(),
      type: z.enum(["photo", "markdown", "video", "service", "package"]),
      x: z
        .number()
        .int()
        .min(0)
        .max(CATALOG_COLUMNS - 1),
      y: z.number().int().min(0).max(MAX_CATALOG_WIDGET_Y),
      w: z.number().int().min(1).max(CATALOG_COLUMNS),
      h: z.number().int().min(1).max(MAX_CATALOG_WIDGET_ROWS),
      markdown: z.string().max(MAX_WIDGET_MARKDOWN_LENGTH),
      media: createMediaSchema(Boolean(pendingWidgetIds)).nullable(),
      alt: text,
      caption: text,
      autoplay: z.boolean().default(false),
      serviceId: z.string().uuid().nullable().optional(),
      serviceTerms: includedServiceTermsSchema.optional(),
      packageId: z.string().uuid().nullable().optional(),
      package: z
        .object({
          id: z.string().uuid(),
          slug: z.string(),
          name: z.string(),
          description: z.string(),
          imageUrl: z.string().nullable(),
        })
        .strict()
        .nullable()
        .optional(),
      service: z
        .object({
          id: z.string().uuid(),
          slug: z.string(),
          name: z.string(),
          description: z.string(),
          imageUrl: z.string().nullable(),
        })
        .strict()
        .nullable()
        .optional(),
    })
    .strict()
    .superRefine((widget, ctx) => {
      if (
        pendingWidgetIds &&
        widget.media?.source === "upload" &&
        !widget.media.id &&
        !pendingWidgetIds.has(widget.id)
      )
        ctx.addIssue({
          code: "custom",
          message: "Choose an uploaded file",
          path: ["media", "id"],
        });

      if (widget.serviceTerms !== undefined && widget.type !== "service")
        ctx.addIssue({
          code: "custom",
          message: "Service terms are only available for service widgets",
          path: ["serviceTerms"],
        });

      if (widget.autoplay && widget.type !== "video")
        ctx.addIssue({
          code: "custom",
          message: "Autoplay is only available for video widgets",
          path: ["autoplay"],
        });

      if (
        widget.type !== "service" &&
        (widget.serviceId != null || widget.service != null)
      )
        ctx.addIssue({
          code: "custom",
          message: "Only service widgets can reference a service",
        });

      if (
        widget.type !== "package" &&
        (widget.packageId != null || widget.package != null)
      )
        ctx.addIssue({
          code: "custom",
          message: "Only package widgets can reference a package",
        });

      if (widget.type === "package") {
        if (!widget.packageId)
          ctx.addIssue({
            code: "custom",
            message: "Choose a package for this widget before saving.",
            path: ["packageId"],
          });

        if (widget.media !== null || widget.markdown !== "")
          ctx.addIssue({
            code: "custom",
            message: "Package widgets cannot contain media or Markdown",
          });
      } else if (widget.type === "service") {
        if (!widget.serviceId)
          ctx.addIssue({
            code: "custom",
            message: "Choose a service for this widget before saving.",
            path: ["serviceId"],
          });

        if (widget.media !== null || widget.markdown !== "")
          ctx.addIssue({
            code: "custom",
            message: "Service widgets cannot contain media or Markdown",
          });
      } else if (widget.type === "markdown") {
        if (!widget.markdown.trim() || widget.media !== null)
          ctx.addIssue({
            code: "custom",
            message: "Markdown widgets require text and no media",
          });
      } else if (!widget.media)
        ctx.addIssue({
          code: "custom",
          message: `Add a ${widget.type} to this widget before saving.`,
        });
      else if (
        widget.media.kind !== (widget.type === "photo" ? "image" : "video") ||
        widget.markdown !== ""
      )
        ctx.addIssue({
          code: "custom",
          message: "Media widget requires matching media and no Markdown",
        });
    });
}

export const widgetSchema = createWidgetSchema();

function createSectionSchema(pendingWidgetIds?: ReadonlySet<string>) {
  return z
    .object({
      id: z.string().uuid(),
      title: text,
      columns: sectionColumnsSchema,
      widgets: z
        .array(createWidgetSchema(pendingWidgetIds))
        .max(MAX_CATALOG_WIDGETS),
    })
    .strict()
    .superRefine(validateSectionLayout);
}

export const sectionSchema = createSectionSchema();

function createSectionsSchema(pendingWidgetIds?: ReadonlySet<string>) {
  return z
    .array(createSectionSchema(pendingWidgetIds))
    .max(MAX_CATALOG_SECTIONS)
    .superRefine((sections, ctx) => {
      const sectionIds = sections.map((section) => section.id);

      const widgetIds = sections.flatMap((section) =>
        section.widgets.map((widget) => widget.id),
      );

      if (
        new Set(sectionIds).size !== sectionIds.length ||
        new Set(widgetIds).size !== widgetIds.length
      )
        ctx.addIssue({
          code: "custom",
          message: "Section and widget IDs must be unique",
        });

      if (widgetIds.length > MAX_CATALOG_WIDGETS)
        ctx.addIssue({
          code: "custom",
          message: `Use at most ${MAX_CATALOG_WIDGETS} widgets`,
        });
    });
}

export const sectionsSchema = createSectionsSchema();

export const draftSectionsSchema = (pendingWidgetIds: ReadonlySet<string>) =>
  createSectionsSchema(pendingWidgetIds);

const storedWidgetSchema = z
  .object({
    id: widgetSchema.shape.id,
    type: widgetSchema.shape.type,
    x: widgetSchema.shape.x,
    y: widgetSchema.shape.y,
    w: widgetSchema.shape.w,
    h: widgetSchema.shape.h,
    markdown: widgetSchema.shape.markdown,
    mediaId: z
      .string()
      .uuid()
      .refine((id) => id === id.toLowerCase(), "Media ID must be canonical")
      .nullable(),
    alt: widgetSchema.shape.alt,
    caption: widgetSchema.shape.caption,
    autoplay: z.boolean(),
    packageId: z
      .string()
      .uuid()
      .refine((id) => id === id.toLowerCase(), "Package ID must be canonical")
      .nullable()
      .optional(),
    serviceTerms: includedServiceTermsSchema.optional(),
    serviceId: z
      .string()
      .uuid()
      .refine((id) => id === id.toLowerCase(), "Service ID must be canonical")
      .nullable()
      .optional(),
  })
  .strict();

export const storedSectionsSchema = z
  .array(
    z
      .object({
        id: sectionSchema.shape.id,
        title: sectionSchema.shape.title,
        columns: sectionColumnsSchema,
        widgets: z.array(storedWidgetSchema),
      })
      .strict(),
  )
  .superRefine((sections, ctx) => {
    const result = sectionsSchema.safeParse(
      sections.map((section) => ({
        ...section,
        widgets: section.widgets.map(({ mediaId, ...widget }) => ({
          ...widget,
          media: mediaId
            ? {
                id: mediaId,
                kind: widget.type === "video" ? "video" : "image",
                source: "upload",
                url: `/v1/catalog-media/${mediaId}`,
              }
            : null,
        })),
      })),
    );

    if (!result.success) {
      for (const issue of result.error.issues)
        ctx.addIssue({
          code: "custom",
          message: issue.message,
          path: issue.path,
        });
    }
  });

export function canvasServiceIds(
  sections: Array<{
    widgets: Array<{ type: string; serviceId?: string | null }>;
  }>,
) {
  return new Set(
    sections.flatMap((section) =>
      section.widgets.flatMap((widget) =>
        widget.type === "service" && widget.serviceId
          ? [widget.serviceId.toLowerCase()]
          : [],
      ),
    ),
  );
}
