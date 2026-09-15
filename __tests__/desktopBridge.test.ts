/**
 * Tests fuer desktopBridge – erkennt die Tauri-Desktop-Shell anhand von window.__TAURI__.
 *
 * @jest-environment jsdom
 */
import { isDesktopShell } from '@/lib/desktopBridge';

describe('isDesktopShell', () => {
  afterEach(() => {
    delete (window as any).__TAURI__;
  });

  it('gibt false zurueck ohne __TAURI__', () => {
    delete (window as any).__TAURI__;
    expect(isDesktopShell()).toBe(false);
  });

  it('gibt true zurueck mit __TAURI__', () => {
    (window as any).__TAURI__ = {};
    expect(isDesktopShell()).toBe(true);
  });
});
