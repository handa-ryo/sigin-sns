import { HttpError } from './http.js';

const TITLE_MAX = 200;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const isValidDate = (value) =>
  typeof value === 'string' &&
  DATE_RE.test(value) &&
  !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
  new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);

const checkTitle = (title, errors) => {
  if (typeof title !== 'string' || title.trim() === '') {
    errors.push({ field: 'title', message: 'title は必須の文字列です' });
  } else if (title.trim().length > TITLE_MAX) {
    errors.push({ field: 'title', message: `title は ${TITLE_MAX} 文字以内にしてください` });
  }
};

const checkDueDate = (dueDate, errors) => {
  if (dueDate !== undefined && dueDate !== null && !isValidDate(dueDate)) {
    errors.push({ field: 'dueDate', message: 'dueDate は YYYY-MM-DD 形式の日付にしてください' });
  }
};

const fail = (errors) => {
  throw new HttpError(400, '入力内容に誤りがあります', errors);
};

export const validateCreateInput = (body) => {
  const errors = [];
  checkTitle(body.title, errors);
  checkDueDate(body.dueDate, errors);
  if (errors.length > 0) fail(errors);

  return { title: body.title.trim(), dueDate: body.dueDate ?? undefined };
};

export const validateUpdateInput = (body) => {
  const errors = [];
  const input = {};

  if (body.title !== undefined) {
    checkTitle(body.title, errors);
    input.title = typeof body.title === 'string' ? body.title.trim() : body.title;
  }
  if (body.done !== undefined) {
    if (typeof body.done !== 'boolean') {
      errors.push({ field: 'done', message: 'done は true または false にしてください' });
    }
    input.done = body.done;
  }
  if (body.dueDate !== undefined) {
    checkDueDate(body.dueDate, errors);
    input.dueDate = body.dueDate;
  }

  if (Object.keys(input).length === 0) {
    errors.push({ field: null, message: '更新する項目（title, done, dueDate）を指定してください' });
  }
  if (errors.length > 0) fail(errors);
  return input;
};
