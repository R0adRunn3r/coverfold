import { describe, expect, it as test } from 'vitest';
import html from '../../index.html?raw';
import en from './en.json';
import it from './it.json';

const texts = (value: unknown): string[] => (typeof value === 'string' ? [value] : Object.values(value as object).flatMap(texts));
const keys = (value: object, path = ''): string[] =>
  Object.entries(value).flatMap(([k, v]) => (typeof v === 'string' ? [`${path}${k}`] : keys(v as object, `${path}${k}.`)));

describe('about section', () => {
  test('says the same as the static page', () => {
    for (const text of texts(en.about)) expect(html).toContain(text);
  });
  test('is translated in full', () => {
    expect(keys(it.about)).toEqual(keys(en.about));
  });
});
