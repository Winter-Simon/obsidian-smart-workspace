import { numberText } from './statistics-format';

// Share the statistics formatter and retain two decimal places for readings.
export const formatProjectReadingNumber = (value: number) => numberText(value, 2);
