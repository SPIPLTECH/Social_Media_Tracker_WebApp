import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";

export const IMPORT_ROW_OUTCOMES = ["CREATED", "UPDATED", "SKIPPED_EXISTING", "DUPLICATE_IN_FILE", "INVALID_ROW", "OTHER_DISTRICT"] as const;
export type ImportRowOutcome = (typeof IMPORT_ROW_OUTCOMES)[number];

const ImportRowSchema = new Schema(
  {
    rowNumber: { type: Number, required: true },
    originalExcelId: { type: String, default: null },
    alcCode: { type: String, default: null },
    alcName: { type: String, default: null },
    outcome: { type: String, enum: IMPORT_ROW_OUTCOMES, required: true },
    alcId: { type: Schema.Types.ObjectId, ref: "ALC", default: null },
    facebookStatus: { type: String, default: null },
    instagramStatus: { type: String, default: null },
    youtubeStatus: { type: String, default: null },
    /** Human-readable problems found on this row (link issues, missing fields, duplicates). */
    messages: { type: [String], default: [] },
    requiresReview: { type: Boolean, default: false },
    /** Original row values, kept for audit even when the row was not imported. */
    values: { type: Schema.Types.Mixed, required: true },
  },
  { _id: false },
);

const ImportSummarySchema = new Schema(
  {
    totalRows: { type: Number, default: 0 },
    created: { type: Number, default: 0 },
    updated: { type: Number, default: 0 },
    skippedExisting: { type: Number, default: 0 },
    duplicateCodesInFile: { type: Number, default: 0 },
    invalidRows: { type: Number, default: 0 },
    /** Existing ALC codes registered under a district the importer does not manage (left unchanged). */
    otherDistrict: { type: Number, default: 0 },
    /** Existing ALCs with no district that were assigned the import's district. */
    districtAssigned: { type: Number, default: 0 },
    invalidFacebook: { type: Number, default: 0 },
    invalidInstagram: { type: Number, default: 0 },
    facebookNeedsReview: { type: Number, default: 0 },
    instagramNeedsReview: { type: Number, default: 0 },
    missingFacebook: { type: Number, default: 0 },
    missingInstagram: { type: Number, default: 0 },
    missingMemberName: { type: Number, default: 0 },
    missingEmail: { type: Number, default: 0 },
    missingDistrict: { type: Number, default: 0 },
    sharedProfileRecords: { type: Number, default: 0 },
    youtubeLinks: { type: Number, default: 0 },
    requiresReview: { type: Number, default: 0 },
  },
  { _id: false },
);

const ImportBatchSchema = new Schema(
  {
    fileName: { type: String, required: true },
    fileType: { type: String, enum: ["xlsx", "csv"], required: true },
    sheetName: { type: String, default: null },
    mode: { type: String, enum: ["skip", "update"], required: true },
    /** District applied to the imported ALCs (always set for district-admin imports). */
    district: { type: String, default: null },
    status: { type: String, enum: ["COMPLETED", "FAILED"], required: true },
    /** Detected mapping of source column header → field. */
    columnMapping: { type: Schema.Types.Mixed, default: {} },
    unmappedColumns: { type: [String], default: [] },
    summary: { type: ImportSummarySchema, default: () => ({}) },
    /** Groups of ALC codes that share the same social profile link. */
    sharedProfiles: {
      type: [{ platform: String, dedupeKey: String, url: String, alcCodes: [String], _id: false }],
      default: [],
    },
    rows: { type: [ImportRowSchema], default: [] },
    error: { type: String, default: null },
    importedBy: { type: Schema.Types.ObjectId, ref: "Admin", default: null },
    importedByEmail: { type: String, default: null },
  },
  { timestamps: true },
);

ImportBatchSchema.index({ createdAt: -1 });
ImportBatchSchema.index({ district: 1, createdAt: -1 });

export type ImportBatchDoc = InferSchemaType<typeof ImportBatchSchema> & { _id: mongoose.Types.ObjectId };
export type ImportSummary = InferSchemaType<typeof ImportSummarySchema>;

export const ImportBatch: Model<ImportBatchDoc> =
  (mongoose.models.ImportBatch as Model<ImportBatchDoc>) || mongoose.model<ImportBatchDoc>("ImportBatch", ImportBatchSchema);
