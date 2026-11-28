import React, {useState} from 'react';
import {Alert, NativeModules, View} from 'react-native';
import {api} from '../api/client';
import {Action, errorMessage, styles} from './Forms';

export function ReportExport({
  dates,
}: {
  dates: {startDate?: string; endDate?: string};
}) {
  const [busy, setBusy] = useState(false);
  async function exportReport(pdf: boolean) {
    setBusy(true);
    try {
      const response = await api.get('/reports/export', {
        params: dates,
        responseType: 'text',
      });
      const saved = await NativeModules.MediaTools.exportReport(
        response.data,
        pdf,
      );
      if (saved) Alert.alert('Export saved');
    } catch (error) {
      Alert.alert('Export failed', errorMessage(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <View style={styles.options}>
      <Action
        title="Save CSV"
        disabled={busy}
        onPress={() => exportReport(false)}
      />
      <Action
        title="Save PDF"
        disabled={busy}
        onPress={() => exportReport(true)}
      />
    </View>
  );
}
