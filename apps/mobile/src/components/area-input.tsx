import { useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Body, Input } from '@/components/ui';
import { color, font } from '@/theme';

export interface AreaOption {
  id: string;
  name: string;
}

const normalize = (s: string) => s.trim().replace(/\s+/g, ' ');
const keyOf = (s: string) => normalize(s).toLowerCase();

/** Resolves typed area text to an existing area_id when matched, or area_name otherwise. */
export function areaPayload(areas: AreaOption[], text: string): { area_id: string } | { area_name: string } | null {
  const cleaned = normalize(text);
  if (cleaned.length < 2) return null;
  const match = areas.find((a) => keyOf(a.name) === keyOf(cleaned));
  return match ? { area_id: match.id } : { area_name: cleaned };
}

export function AreaInput({
  areas,
  value,
  onChangeText,
  label = 'Area',
  placeholder = 'Type your area (e.g. Taki, Owode)',
}: {
  areas: AreaOption[];
  value: string;
  onChangeText: (text: string) => void;
  label?: string;
  placeholder?: string;
}) {
  const [focused, setFocused] = useState(false);

  const query = keyOf(value);
  const exact = useMemo(() => (query ? areas.find((a) => keyOf(a.name) === query) : undefined), [areas, query]);
  const suggestions = useMemo(() => {
    if (!focused || !query) return [];
    const starts: AreaOption[] = [];
    const contains: AreaOption[] = [];
    for (const a of areas) {
      const k = keyOf(a.name);
      if (k === query) continue;
      if (k.startsWith(query)) starts.push(a);
      else if (k.includes(query)) contains.push(a);
    }
    return [...starts, ...contains].slice(0, 6);
  }, [areas, focused, query]);

  const showNewHint = normalize(value).length >= 2 && !exact && suggestions.length === 0;

  return (
    <View style={{ gap: 8 }}>
      <Input
        label={label}
        icon="map-pin"
        value={value}
        onChangeText={onChangeText}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        placeholder={placeholder}
        maxLength={80}
        autoCapitalize="words"
      />
      {suggestions.length > 0 ? (
        <View style={{ gap: 6 }}>
          {suggestions.map((a) => (
            <Pressable
              key={a.id}
              accessibilityRole="button"
              onPress={() => {
                onChangeText(a.name);
                setFocused(false);
              }}
              style={{
                paddingHorizontal: 14,
                paddingVertical: 12,
                borderRadius: 12,
                backgroundColor: color.cream2,
                borderWidth: 1,
                borderColor: color.line,
              }}
            >
              <Text style={{ fontFamily: font.semi, fontSize: 15, color: color.navy }}>{a.name}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {showNewHint ? <Body muted style={{ fontSize: 13 }}>Not in the list — we will add this as your area.</Body> : null}
    </View>
  );
}
