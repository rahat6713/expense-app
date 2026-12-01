import React, {useState} from 'react';
import {useTranslation} from 'react-i18next';
import {
  Alert,
  NativeModules,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  TextInputProps,
  View,
} from 'react-native';

export function errorMessage(error: any) {
  return (
    error.response?.data?.error?.message ??
    error.message ??
    'Unable to connect. Try again.'
  );
}

export function Field({label, ...props}: TextInputProps & {label: string}) {
  const {t} = useTranslation();
  const translated = t(`ui.${label}`, {defaultValue: label});
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{translated}</Text>
      <TextInput
        accessibilityLabel={translated}
        placeholderTextColor="#66758A"
        style={styles.input}
        {...props}
      />
    </View>
  );
}

export function Action({
  title,
  onPress,
  disabled = false,
  selected = false,
}: {
  title: string;
  onPress: () => void;
  disabled?: boolean;
  selected?: boolean;
}) {
  const {t} = useTranslation();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{disabled, selected}}
      disabled={disabled}
      onPress={onPress}
      style={[
        styles.action,
        selected && styles.selected,
        disabled && styles.disabled,
      ]}>
      <Text style={selected ? styles.selectedText : styles.label}>
        {t(`ui.${title}`, {defaultValue: title})}
      </Text>
    </Pressable>
  );
}

export function Dropdown({
  label,
  placeholder,
  value,
  options,
  choose,
  disabled,
}: {
  label: string;
  placeholder: string;
  value?: string;
  options: {key: string; label: string}[];
  choose: (value: string) => void;
  disabled?: boolean;
}) {
  const {t} = useTranslation();
  const [open, setOpen] = useState(false);
  const option = options.find(item => item.key === value);
  return (
    <View style={styles.field}>
      <Text style={styles.label}>
        {t(`ui.${label}`, {defaultValue: label})}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{expanded: open, disabled: !!disabled}}
        onPress={() => setOpen(previous => !previous)}
        disabled={disabled}
        style={styles.action}>
        <Text style={styles.label}>
          {option
            ? t(`ui.${option.label}`, {defaultValue: option.label})
            : t(`ui.${placeholder}`, {defaultValue: placeholder})}{' '}
          ▾
        </Text>
      </Pressable>
      {open &&
        !disabled &&
        options.map(item => (
          <Action
            key={item.key}
            title={item.label}
            selected={item.key === value}
            onPress={() => {
              choose(item.key);
              setOpen(false);
            }}
          />
        ))}
    </View>
  );
}

export function Options({
  label,
  options,
  value,
  choose,
}: {
  label: string;
  options: {key: string; label: string}[];
  value?: string;
  choose: (key: string) => void;
}) {
  const {t} = useTranslation();
  return (
    <View style={styles.field}>
      <Text style={styles.label}>
        {t(`ui.${label}`, {defaultValue: label})}
      </Text>
      <View style={styles.options}>
        {options.map(option => (
          <Action
            key={option.key}
            title={option.label}
            selected={option.key === value}
            onPress={() => choose(option.key)}
          />
        ))}
      </View>
    </View>
  );
}

export function DateField({
  label,
  value,
  onChange,
  includeTime,
  clearable = true,
  disabled = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  includeTime?: boolean;
  clearable?: boolean;
  disabled?: boolean;
}) {
  const {t} = useTranslation();
  const date = value
    ? new Date(value.includes('T') ? value : `${value}T12:00:00`)
    : new Date();

  async function pick() {
    try {
      const valueMs = await NativeModules.MediaTools.pickDate(
        date.valueOf(),
        !!includeTime,
      );
      if (valueMs == null) return;
      const selected = new Date(valueMs);
      if (includeTime) {
        onChange(selected.toISOString());
        return;
      }
      const local = new Date(valueMs - selected.getTimezoneOffset() * 60_000);
      onChange(local.toISOString().slice(0, 10));
    } catch (error) {
      Alert.alert(t('common.retry'), errorMessage(error));
    }
  }

  return (
    <View style={styles.field}>
      <Text style={styles.label}>
        {t(`ui.${label}`, {defaultValue: label})}
      </Text>
      <Action
        title={
          value
            ? includeTime
              ? date.toLocaleString()
              : date.toLocaleDateString()
            : 'Choose date'
        }
        onPress={pick}
        disabled={disabled}
      />
      {clearable && !!value && !includeTime && (
        <Action
          title="Clear date"
          disabled={disabled}
          onPress={() => onChange('')}
        />
      )}
    </View>
  );
}

export function displayCode(code: string) {
  return code
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/^./, first => first.toUpperCase());
}

export function minorUnits(value: string) {
  const [major, decimal = ''] = value.trim().replace(',', '.').split('.');
  const amount = Number(major) * 100 + Number(decimal.padEnd(2, '0'));
  if (
    !/^\d+(?:[.,]\d{1,2})?$/.test(value.trim()) ||
    !Number.isSafeInteger(amount)
  ) {
    throw new Error('Enter an amount with up to two decimal places.');
  }
  return amount;
}

export function confirm(title: string, message: string, action: () => void) {
  Alert.alert(title, message, [
    {text: 'Cancel', style: 'cancel'},
    {text: title, style: 'destructive', onPress: action},
  ]);
}

export const styles = StyleSheet.create({
  page: {padding: 16, gap: 12},
  card: {backgroundColor: '#FFF', padding: 16, borderRadius: 12, gap: 6},
  title: {fontSize: 22, fontWeight: '700', color: '#13283F'},
  label: {fontSize: 15, fontWeight: '600', color: '#13283F'},
  detail: {color: '#44546A'},
  error: {color: '#A42318'},
  field: {gap: 5},
  input: {
    minHeight: 48,
    padding: 10,
    backgroundColor: '#FFF',
    borderColor: '#8292A5',
    borderWidth: 1,
    borderRadius: 8,
    color: '#13283F',
  },
  action: {
    minHeight: 44,
    borderRadius: 8,
    backgroundColor: '#DBEAF2',
    padding: 10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  selected: {backgroundColor: '#176B87'},
  selectedText: {fontWeight: '600', color: '#FFF'},
  disabled: {opacity: 0.55},
  options: {flexDirection: 'row', flexWrap: 'wrap', gap: 8},
});
