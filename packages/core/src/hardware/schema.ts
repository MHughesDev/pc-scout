import type { PartCategory } from '../taxonomy/categories.js';

export type AttributeValue = string | number | boolean;
export interface HardwareField {
  label: string;
  kind: 'text' | 'number' | 'boolean';
  unit?: string;
  aliases?: readonly string[];
  options?: readonly string[];
  min?: number;
  max?: number;
  read: (text: string) => AttributeValue | undefined;
  parse?: (value: string) => AttributeValue | undefined;
}

export type HardwareSchema = Partial<Record<PartCategory, Record<string, HardwareField>>>;
