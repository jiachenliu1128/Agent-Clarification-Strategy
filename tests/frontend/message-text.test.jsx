import React from 'react';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MessageText } from '../../src/message-text';

describe('assistant message emphasis', () => {
  it('shows single and double asterisk emphasis as bold without visible markers', () => {
    const { container } = render(<MessageText text={'Use *Navigo Découverte* or **day passes**.'} />);
    expect(screen.getByText('Navigo Découverte').tagName).toBe('STRONG');
    expect(screen.getByText('day passes').tagName).toBe('STRONG');
    expect(container).toHaveTextContent('Use Navigo Découverte or day passes.');
  });

  it('keeps model supplied HTML as text', () => {
    const { container } = render(<MessageText text={'**<img src=x onerror=alert(1)>**'} />);
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByText('<img src=x onerror=alert(1)>').tagName).toBe('STRONG');
  });
});
