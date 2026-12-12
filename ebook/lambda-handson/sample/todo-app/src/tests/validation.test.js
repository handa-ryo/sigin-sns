import { describe, it, expect } from 'vitest';
import { validateCreateInput, validateUpdateInput } from '../lib/validation.js';

describe('validateCreateInput', () => {
  it('正しい入力を受け付け、title の前後の空白を取り除く', () => {
    expect(validateCreateInput({ title: '  買い物  ', dueDate: '2026-12-20' }))
      .toEqual({ title: '買い物', dueDate: '2026-12-20' });
  });

  it('title がないとエラー', () => {
    expect(() => validateCreateInput({})).toThrow('入力内容に誤りがあります');
  });

  it('存在しない日付はエラー', () => {
    try {
      validateCreateInput({ title: 'x', dueDate: '2026-02-30' });
      expect.unreachable();
    } catch (err) {
      expect(err.statusCode).toBe(400);
      expect(err.details[0].field).toBe('dueDate');
    }
  });
});

describe('validateUpdateInput', () => {
  it('done が真偽値でないとエラー', () => {
    expect(() => validateUpdateInput({ done: 'yes' })).toThrow();
  });

  it('空のボディはエラー', () => {
    expect(() => validateUpdateInput({})).toThrow();
  });
});
