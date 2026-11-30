import { describe, it, expect, beforeEach } from 'vitest';
import { fillForm } from '../../../src/content/filler';
import type { LoginForm } from '../../../src/content/detector';

function createForm(): { form: LoginForm; events: string[] } {
  const username = document.createElement('input');
  username.type = 'text';
  const password = document.createElement('input');
  password.type = 'password';
  document.body.append(username, password);

  const events: string[] = [];
  username.addEventListener('input', () => events.push('username:input'));
  username.addEventListener('change', () => events.push('username:change'));
  password.addEventListener('input', () => events.push('password:input'));
  password.addEventListener('change', () => events.push('password:change'));

  return {
    form: { form: null, usernameField: username, passwordField: password },
    events,
  };
}

describe('fillForm', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('writes username and password with native setter and fires input/change events', async () => {
    const { form, events } = createForm();

    await fillForm(form, { username: 'alice', plainPassword: 's3cret!' });

    expect(form.usernameField.value).toBe('alice');
    expect(form.passwordField.value).toBe('s3cret!');
    expect(events).toEqual(['username:input', 'username:change', 'password:input', 'password:change']);
  });

  it('overwrites previously typed values', async () => {
    const { form } = createForm();
    form.usernameField.value = 'old';
    form.passwordField.value = 'old-password';

    await fillForm(form, { username: 'new-user', plainPassword: 'new-password' });

    expect(form.usernameField.value).toBe('new-user');
    expect(form.passwordField.value).toBe('new-password');
  });
});
