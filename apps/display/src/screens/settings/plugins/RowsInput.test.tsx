import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { RowsInput } from './RowsInput';

function Harness({
  initial,
  format,
  onValue,
  onIssue,
}: {
  initial: string;
  format: 'birthdays' | 'pets';
  onValue: (v: string) => void;
  onIssue: (i: string | null) => void;
}) {
  const [value, setValue] = useState(initial);
  return (
    <RowsInput
      format={format}
      plugin="test"
      label="List"
      value={value}
      onChange={(v) => {
        setValue(v);
        onValue(v);
      }}
      onIssue={onIssue}
    />
  );
}

describe('setup row editor', () => {
  it('shows birthdays as rows and writes edits back as the same text', () => {
    const onValue = vi.fn();
    const onIssue = vi.fn();
    render(
      <Harness
        format="birthdays"
        initial="Mia 2015-03-14; Grandma 03-02"
        onValue={onValue}
        onIssue={onIssue}
      />,
    );
    const names = screen.getAllByLabelText('Name') as HTMLInputElement[];
    expect(names.map((n) => n.value)).toEqual(['Mia', 'Grandma']);
    fireEvent.change(names[1]!, { target: { value: 'Nana' } });
    expect(onValue).toHaveBeenLastCalledWith('Mia 2015-03-14; Nana 03-02');

    // A new row stays out of the text, and blocks Save, until it has a date.
    fireEvent.click(screen.getByText('+ Add a birthday'));
    fireEvent.change(screen.getAllByLabelText('Name')[2]!, { target: { value: 'Leo' } });
    expect(onIssue).toHaveBeenLastCalledWith('Pick the month and day.');
    fireEvent.change(screen.getAllByLabelText('Month')[2]!, { target: { value: '7' } });
    fireEvent.change(screen.getAllByLabelText('Day')[2]!, { target: { value: '4' } });
    expect(onValue).toHaveBeenLastCalledWith('Mia 2015-03-14; Nana 03-02; Leo 07-04');
    expect(onIssue).toHaveBeenLastCalledWith(null);
  });

  it('keeps an entry it cannot read and flags it', () => {
    const onIssue = vi.fn();
    render(
      <Harness
        format="birthdays"
        initial="Mia 03-14; Leo someday"
        onValue={vi.fn()}
        onIssue={onIssue}
      />,
    );
    expect((screen.getByLabelText('Entry as typed') as HTMLInputElement).value).toBe('Leo someday');
    expect(onIssue).toHaveBeenLastCalledWith(
      'Mantel cannot read “Leo someday”. Fix it or remove it.',
    );
    // Fixed, it becomes a row.
    fireEvent.change(screen.getByLabelText('Entry as typed'), { target: { value: 'Leo 5/9' } });
    expect(screen.queryByLabelText('Entry as typed')).toBeNull();
    expect(onIssue).toHaveBeenLastCalledWith(null);
  });

  it('edits pets and their jobs with times', () => {
    const onValue = vi.fn();
    render(
      <Harness
        format="pets"
        initial="Biscuit: breakfast 7:30"
        onValue={onValue}
        onIssue={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByText('+ Add a job'));
    fireEvent.change(screen.getByLabelText('Job 2'), { target: { value: 'walk' } });
    expect(onValue).toHaveBeenLastCalledWith('Biscuit: Breakfast 7:30, walk');
    fireEvent.change(screen.getByLabelText('Job 2 time (optional)'), {
      target: { value: '18:00' },
    });
    expect(onValue).toHaveBeenLastCalledWith('Biscuit: Breakfast 7:30, walk 18:00');
  });
});
