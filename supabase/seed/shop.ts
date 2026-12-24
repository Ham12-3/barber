/** The fictional shop used for local development. All details are made up. */

export const shop = {
  slug: "northgate-barbers",
  name: "Northgate Barbers",
  address: "12 Example Street, London",
};

export const services = [
  { key: "haircut", name: "Haircut", minutes: 30, pence: 2200, weight: 9, description: "Scissor or clipper cut" },
  { key: "fade", name: "Skin fade", minutes: 45, pence: 2800, weight: 8, description: "Faded down to the skin" },
  { key: "cut-beard", name: "Haircut and beard", minutes: 45, pence: 3200, weight: 6, description: "Cut with a beard shape-up" },
  { key: "beard", name: "Beard trim", minutes: 15, pence: 1200, weight: 3, description: "Shape and line-up" },
  { key: "kids", name: "Kids' cut", minutes: 30, pence: 1600, weight: 3, description: "For under 12s" },
  { key: "shave", name: "Hot towel shave", minutes: 30, pence: 2500, weight: 1, description: "Traditional wet shave" },
] as const;

export type ServiceKey = (typeof services)[number]["key"];

type SeedBarber = {
  key: string;
  name: string;
  daysOff: number[]; // 1 is Monday
  notOffered: ServiceKey[];
  priceOverrides: Partial<Record<ServiceKey, number>>;
};

// At least two barbers work every day, so the diary is never empty.
export const barbers: SeedBarber[] = [
  { key: "marcus", name: "Marcus", daysOff: [1, 2], notOffered: [], priceOverrides: { fade: 3200 } },
  { key: "yusuf", name: "Yusuf", daysOff: [3, 7], notOffered: [], priceOverrides: {} },
  { key: "dani", name: "Dani", daysOff: [4, 5], notOffered: ["shave"], priceOverrides: {} },
];

export const minutesOf = (time: string) => {
  const [hours = 0, minutes = 0] = time.split(":").map(Number);
  return hours * 60 + minutes;
};

export function hoursFor(weekday: number) {
  return weekday === 7
    ? { open: "10:00", close: "16:00", breakStart: "13:00", breakEnd: "13:30" }
    : { open: "09:00", close: "18:00", breakStart: "13:00", breakEnd: "13:30" };
}

export type ClientKind = "regular" | "overdue" | "overdue-but-booked" | "new";

/** 40 clients. Names are invented and emails use example.com. */
export const clients: { name: string; kind: ClientKind }[] = [
  ...names("regular", [
    "Aaron Blake", "Amir Hussain", "Ben Carter", "Callum Reid", "Chidi Okafor", "Connor Walsh",
    "Daniel Osei", "Dev Patel", "Elliot Shaw", "Femi Adeyemi", "George Lamb", "Hamza Khan",
    "Isaac Mensah", "Jake Turner", "Jamal Edwards", "Kieran Doyle", "Leo Martins", "Liam Foster",
    "Mateusz Nowak", "Mohammed Ali", "Nathan Brooks", "Omar Farah",
  ]),
  ...names("overdue", [
    "Oliver Grant", "Patrick Byrne", "Rahul Sharma", "Reece Palmer",
    "Ryan Cole", "Samuel Boateng", "Sean Murphy", "Tariq Aziz",
  ]),
  ...names("overdue-but-booked", ["Theo Papadakis", "Tom Hughes", "Tyrone Bailey"]),
  ...names("new", [
    "Victor Mbeki", "Will Sanders", "Xavier Pinto", "Yannick Dubois",
    "Zach Morris", "Joel Simmons", "Kofi Asante",
  ]),
];

function names(kind: ClientKind, list: string[]) {
  return list.map((name) => ({ name, kind }));
}
