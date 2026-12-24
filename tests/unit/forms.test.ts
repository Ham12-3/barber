import { describe, expect, it } from "vitest";
import * as forms from "@/app/(staff)/settings/forms";
import { invalid } from "@/core/form-state";

const problems = (result: { success: boolean; error?: Parameters<typeof invalid>[0] }) =>
  result.error ? invalid(result.error).errors : null;

describe("settings forms", () => {
  it("reads a service", () => {
    const form = { name: " Fade ", description: "", duration_minutes: "45", price_pence: "28.50", active: "on" };
    expect(forms.serviceForm.parse(form)).toEqual({
      name: "Fade", description: "", duration_minutes: 45, price_pence: 2850, active: true,
    });
    expect(forms.serviceForm.parse({ ...form, active: undefined }).active).toBe(false);
  });

  it("explains each wrong field", () => {
    const result = forms.serviceForm.safeParse({ name: "", description: "", duration_minutes: "4", price_pence: "free" });
    expect(problems(result)).toEqual({
      name: "Enter a name.", duration_minutes: "Enter 5 to 480 minutes.", price_pence: "Enter a price such as 22 or 22.50.",
    });
  });

  it("treats a blank price or length as the usual one, but zero as zero", () => {
    const row = { service_id: "7b0f7f0e-6f0c-4c0a-8a51-0b1d8a4f9b11", offered: "on" };
    expect(forms.offeredForm.parse({ ...row, price_pence: "", duration_minutes: " " }))
      .toMatchObject({ price_pence: null, duration_minutes: null });
    expect(forms.offeredForm.parse({ ...row, price_pence: "0", duration_minutes: "20" }))
      .toMatchObject({ price_pence: 0, duration_minutes: 20 });
    expect(forms.offeredForm.safeParse({ ...row, price_pence: "x", duration_minutes: "" }).success).toBe(false);
  });

  it("reads whole days and part days off", () => {
    expect(forms.timeOffForm.parse({ kind: "days", from: "2027-01-04", to: "2027-01-05", reason: "" }))
      .toEqual({ from: "2027-01-04", to: "2027-01-05", reason: "", part: null });
    expect(forms.timeOffForm.parse({ kind: "part", from: "2027-01-04", start: "09:30", end: "11:00", reason: "Dentist" }))
      .toEqual({ from: "2027-01-04", to: "2027-01-04", reason: "Dentist", part: { start: 570, end: 660 } });
    expect(problems(forms.timeOffForm.safeParse({ kind: "days", from: "2027-01-05", to: "2027-01-04", reason: "" })))
      .toHaveProperty("to");
    expect(problems(forms.timeOffForm.safeParse({ kind: "part", from: "2027-01-05", start: "11:00", end: "09:00", reason: "" })))
      .toHaveProperty("end");
    expect(forms.timeOffForm.safeParse({ kind: "days", from: "2027-02-30", to: "2027-03-01", reason: "" }).success).toBe(false);
  });

  it("reads a week and points at the day that is wrong", () => {
    const form = new FormData();
    const fill = (values: Record<string, string>) => Object.entries(values).forEach(([key, value]) => form.set(key, value));
    fill({ "works-1": "on", "start-1": "09:00", "end-1": "17:00", "break-1": "on", "breakStart-1": "13:00", "breakEnd-1": "13:30" });
    fill({ "start-2": "09:00", "end-2": "17:00" }); // not ticked, so a day off
    expect(forms.readHours(form)).toEqual({
      week: [{ weekday: 1, work: [{ start: 540, end: 1020 }], breaks: [{ start: 780, end: 810 }] }],
    });
    fill({ "works-3": "on", "start-3": "17:00", "end-3": "09:00", "works-4": "on", "start-4": "", "end-4": "09:00" });
    expect(forms.readHours(form)).toEqual({ errors: {
      "day-3": "Wednesday: the finish must be after the start.", "day-4": "Thursday: fill in every time.",
    } });
  });
});
