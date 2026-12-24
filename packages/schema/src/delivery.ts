import { z } from 'zod';
import { Id, IsoTime } from './common';
import { ExportKind } from './package';

const ids = z
  .array(Id)
  .min(1)
  .refine((list) => new Set(list).size === list.length, 'Duplicate selection');
const person = z.string().trim().min(1).max(100);
const reportId = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[^<>:"/\\|?*\p{Cc}]+$/u);
const scope = {
  reportId,
  spaceIds: ids,
  preparedBy: person,
  reviewedBy: person,
  approvedBy: person,
  reason: z.string().trim().min(1).max(500),
};
export const InspectionPrintRevision = z
  .object({
    ...scope,
    revision: z.number().int().positive(),
    issuedAt: IsoTime,
    previous: z.number().int().positive().optional(),
    exceptions: z.array(z.string()),
  })
  .strict();
export type InspectionPrintRevision = z.infer<typeof InspectionPrintRevision>;
const key = z.uuid();
export const InspectionDeliveryRevision = InspectionPrintRevision.extend({
  key,
  issueIds: ids,
  state: z.enum(['current', 'stale', 'superseded']),
  files: z.array(z.string()),
});
export type InspectionDeliveryRevision = z.infer<typeof InspectionDeliveryRevision>;
export const InspectionDeliveryOptions = z
  .object({
    photos: z.boolean(),
    videos: z.boolean(),
    clouds: z.boolean(),
    paths: z.boolean(),
    measurements: z.boolean(),
    projectPdf: z.boolean(),
    registerPdf: z.boolean(),
    issuesCsv: z.boolean(),
    measurementsCsv: z.boolean(),
    exports: z.array(ExportKind),
    allowAi: z.boolean(),
    encrypted: z.boolean(),
  })
  .strict();
export type InspectionDeliveryOptions = z.infer<typeof InspectionDeliveryOptions>;
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const request = { projectId: z.string().min(1) };
const saved = { ...request, issueRevision: digest };
const preview = { ...saved, key, options: InspectionDeliveryOptions };
const failed = z.object({ ok: z.literal(false), error: z.string() });
const result = z.union([
  z.object({
    ok: z.literal(true),
    canceled: z.boolean(),
    path: z.string().optional(),
    bytes: z.number().optional(),
  }),
  failed,
]);
export const deliveryIpc = {
  'delivery:attachments': {
    request: z.object(request).strict(),
    response: z.union([z.object({ ok: z.literal(true), files: z.array(z.string()) }), failed]),
  },
  'delivery:list': {
    request: z.object(request).strict(),
    response: z.union([
      z.object({ ok: z.literal(true), revisions: z.array(InspectionDeliveryRevision) }),
      failed,
    ]),
  },
  'delivery:issue': {
    request: z.object({ ...saved, ...scope, issueIds: ids }).strict(),
    response: z.union([
      z.object({ ok: z.literal(true), revision: InspectionDeliveryRevision }),
      failed,
    ]),
  },
  'delivery:preview': {
    request: z.object(preview).strict(),
    response: z.union([
      z.object({
        ok: z.literal(true),
        files: z.array(z.object({ path: z.string(), bytes: z.number().int().nonnegative() })),
        missing: z.array(z.string()),
        omitted: z.array(z.string()),
        token: digest,
      }),
      failed,
    ]),
  },
  'delivery:export': {
    request: z.object({ ...preview, token: digest, passphrase: z.string().optional() }).strict(),
    response: result,
  },
  'delivery:save': {
    request: z.object({ ...request, key, file: z.string().min(1).max(255) }).strict(),
    response: result,
  },
} as const;
