import i18n from 'i18next';
import {initReactI18next} from 'react-i18next';
import {secureGet, secureSet} from './secureStore';
import en from '../locales/en.json';
import hi from '../locales/hi.json';
import zh from '../locales/zh.json';

export async function initI18n() {
  const lng = (await secureGet('language')) || 'en';
  await i18n.use(initReactI18next).init({
    resources: {
      en: {translation: en},
      hi: {translation: hi},
      zh: {translation: zh},
    },
    lng,
    fallbackLng: 'en',
    interpolation: {escapeValue: false},
  });
}

export async function setLanguage(lng: string) {
  await secureSet('language', lng);
  await i18n.changeLanguage(lng);
}
