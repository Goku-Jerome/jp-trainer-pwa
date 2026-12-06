import { useCallback, useEffect, useState } from 'react';
import {
  db,
  DEFAULT_SETTINGS,
  updateUserSettings,
  useDexieLiveQuery,
} from '../db/database';
import { pingOllamaTags } from '../services/ollama';

export interface LocalAIState {
  hasLocalAI: boolean;
  models: string[];
  activeModel: string;
  isChecking: boolean;
  refresh: () => Promise<void>;
}

export function useLocalAI(): LocalAIState {
  const settings = useDexieLiveQuery(
    () => db.settings.get('user'),
    [],
    DEFAULT_SETTINGS,
  );
  const ollamaUrl = settings?.ollamaUrl ?? DEFAULT_SETTINGS.ollamaUrl;
  const savedModel = settings?.ollamaModel ?? '';

  const [hasLocalAI, setHasLocalAI] = useState(false);
  const [models, setModels] = useState<string[]>([]);
  const [isChecking, setIsChecking] = useState(true);

  const checkConnection = useCallback(async () => {
    setIsChecking(true);
    const result = await pingOllamaTags(ollamaUrl, 500);
    setHasLocalAI(result.reachable);
    setModels(result.models);
    setIsChecking(false);

    if (result.reachable && result.models.length > 0 && !savedModel) {
      await updateUserSettings({ ollamaModel: result.models[0] });
    }
  }, [ollamaUrl, savedModel]);

  useEffect(() => {
    let active = true;
    const run = async () => {
      setIsChecking(true);
      const result = await pingOllamaTags(ollamaUrl, 500);
      if (!active) return;

      setHasLocalAI(result.reachable);
      setModels(result.models);
      setIsChecking(false);

      if (result.reachable && result.models.length > 0 && !savedModel) {
        await updateUserSettings({ ollamaModel: result.models[0] });
      }
    };
    void run();

    return () => {
      active = false;
    };
  }, [ollamaUrl, savedModel]);

  const activeModel =
    savedModel && models.includes(savedModel)
      ? savedModel
      : (models[0] ?? savedModel);

  return {
    hasLocalAI,
    models,
    activeModel,
    isChecking,
    refresh: checkConnection,
  };
}
