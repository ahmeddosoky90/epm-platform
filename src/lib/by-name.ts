/**
 * An empty object for totals under names that people typed (a category, a status, a portfolio). A plain {} already has
 * entries such as "__proto__" and "constructor", so a name like that would change every object in the process.
 */
export const byName = <T>(): Record<string, T> => Object.create(null);
