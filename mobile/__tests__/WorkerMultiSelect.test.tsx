import React from 'react';
import {Pressable} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {expect, it, jest} from '@jest/globals';
import {api} from '../src/api/client';
import {Action, Field} from '../src/components/Forms';
import {WorkerMultiSelect} from '../src/components/WorkerFilter';

jest.mock('../src/api/client', () => ({api: {get: jest.fn()}}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: {defaultValue?: string}) =>
      options?.defaultValue ?? key,
  }),
}));

it('shows all pages of workers as a checklist without a search field', async () => {
  const alex = {
    _id: 'one',
    name: 'Alex Brown',
    workerId: 'WKR-001',
    designation: 'Worker',
  };
  const dan = {
    _id: 'two',
    name: 'Dan Simons',
    workerId: 'WKR-002',
    designation: 'Worker',
  };
  const load = jest
    .mocked(api.get)
    .mockResolvedValueOnce({data: {data: [alex], meta: {pages: 2}}})
    .mockResolvedValueOnce({data: {data: [dan], meta: {pages: 2}}});
  const onChange = jest.fn();
  const picker = renderer.create(
    <WorkerMultiSelect values={[]} onChange={onChange} />,
  );
  const checkboxes = () =>
    picker.root
      .findAllByType(Pressable)
      .filter(node => node.props.accessibilityRole === 'checkbox');

  try {
    await act(async () => {
      picker.root.findByType(Action).props.onPress();
    });
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 20));
    });
    for (const page of [1, 2]) {
      expect(load).toHaveBeenNthCalledWith(
        page,
        '/workers',
        expect.objectContaining({
          params: expect.objectContaining({page}),
        }),
      );
    }
    expect(checkboxes()).toHaveLength(2);

    act(() => checkboxes()[0].props.onPress());
    expect(picker.root.findAllByType(Field)).toHaveLength(0);
    act(() => checkboxes()[1].props.onPress());
    act(() =>
      picker.root
        .findAllByType(Action)
        .find(node => node.props.title === 'Done')!
        .props.onPress(),
    );
    expect(onChange).toHaveBeenCalledWith([
      {_id: alex._id, name: alex.name},
      {_id: dan._id, name: dan.name},
    ]);
    expect(load).toHaveBeenCalledTimes(2);
  } finally {
    act(() => picker.unmount());
  }
});
