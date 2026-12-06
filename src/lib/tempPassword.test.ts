import { describe, it, expect } from 'vitest';
import { generateTempPassword, isValidEmail } from './tempPassword';

describe('generateTempPassword', () => {
  it('has the requested length and only unambiguous characters', () => {
    for (let i = 0; i < 200; i++) {
      const p = generateTempPassword();
      expect(p).toHaveLength(14);
      expect(p).not.toMatch(/[0O1lI]/);
      expect(p).toMatch(/[0-9]/);
      expect(p).toMatch(/[a-zA-Z]/);
    }
  });

  it('does not repeat', () => {
    const set = new Set(Array.from({ length: 100 }, () => generateTempPassword()));
    expect(set.size).toBe(100);
  });

  it('rejects too short lengths', () => {
    expect(() => generateTempPassword(4)).toThrow();
  });
});

describe('isValidEmail', () => {
  it('accepts normal addresses and rejects malformed ones', () => {
    expect(isValidEmail('a@example.com')).toBe(true);
    expect(isValidEmail('a@example')).toBe(false);
    expect(isValidEmail('a example@x.com')).toBe(false);
    expect(isValidEmail('')).toBe(false);
  });
});
