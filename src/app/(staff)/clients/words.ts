export const daysAgo = (days: number) => (days === 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`);
export const everyDays = (days: number) => (Math.round(days) <= 1 ? "every day" : `every ${Math.round(days)} days`);
