import { z } from "zod";

export const AthleteSchema = z.object({
  id: z.number(),
  firstName: z.string(),
  lastName: z.string(),
  clubName: z.string().nullable(),
  homeRun: z.string().nullable(),
  homeRunShortName: z.string().nullable().optional(),
});

// Rsbuild copies saved profiles verbatim. Reject undeclared fields throughout
// the public asset instead of silently stripping them from the parsed value.
export const WeatherSchema = z.strictObject({
  temperatureC: z.number().finite(),
  weatherCode: z.number().finite(),
  windSpeedMs: z.number().finite(),
  windDirectionDeg: z.number().finite(),
});

export const RunSchema = z
  .strictObject({
    eventName: z.string().min(1),
    eventId: z.number().int().positive(),
    eventEdition: z.number().int().positive(),
    eventDate: z.string().datetime(),
    finishTime: z.string().regex(/^\d{1,2}:\d{2}(:\d{2})?$/),
    finishTimeSeconds: z.number().int().positive(),
    position: z.number().int().positive(),
    totalFinishers: z.number().int().positive(),
    genderPosition: z.number().int().positive(),
    ageGrade: z.number().min(0),
    ageCategory: z.string().min(1),
    wasPb: z.boolean(),
    wasFirstVisit: z.boolean(),
    countryISO: z.string().nullable().optional(),
    eventUrl: z.string().nullable().optional(),
    resultsUrl: z.string().nullable().optional(),
    coordinates: z.tuple([z.number(), z.number()]).nullable().optional(), // [lat, lng] (LatLng order)
    weather: WeatherSchema.nullable().optional(),
  })
  .refine((run) => run.position <= run.totalFinishers, {
    path: ["position"],
    message: "Finish position exceeds the number of finishers",
  });

export const ProfileSchema = z.strictObject({
  schemaVersion: z.literal(1),
  generatedAt: z.string(),
  eventCountries: z.array(z.string().length(2)).default([]),
  athlete: z.strictObject({
    id: z.number(),
    fullName: z.string(),
    clubName: z.string().nullable(),
    homeRun: z.string().nullable(),
    homeRunShortName: z.string().nullable().optional(),
  }),
  runs: z.array(RunSchema),
});

/** Props shared by the D3 charts. */
export interface ChartProps<Data> {
  data: Data;
  width?: number;
  height?: number;
}

export type Athlete = z.infer<typeof AthleteSchema>;
export type Weather = z.infer<typeof WeatherSchema>;
export type Run = z.infer<typeof RunSchema>;
export type Profile = z.infer<typeof ProfileSchema>;
