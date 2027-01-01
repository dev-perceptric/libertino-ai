import type { CreationKind, StudioModelInfo } from '@libertino/contracts';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, TextInput, View } from 'react-native';
import type { Choices } from '@/lib/form';
import { C, F, ROUND, SIDE } from '@/lib/theme';
import { ICONS, KINDS, NAMES } from '@/lib/words';
import { Row, Sheet } from './Sheet';
import { Chip, MakerLogo, Pixel, Text } from './ui';

const AUTO = 'Auto';
// A search box helps once the choices fill more than a screen, as voices often do.
const LONG = 40;

function Search({ value, onChange, hint }: { value: string; onChange: (v: string) => void; hint: string }) {
  return <TextInput value={value} onChangeText={onChange} placeholder={hint} accessibilityLabel={hint} placeholderTextColor={C.inkMuted} autoCorrect={false} style={S.search} />;
}

// Every model, a kind at a time. Choosing one also changes what the chat makes.
export function ModelSheet({ open, kind, models, chosen, onPick, onClose }: { open: boolean; kind: CreationKind; models: StudioModelInfo[]; chosen: string | null; onPick: (kind: CreationKind, id: string) => void; onClose: () => void }) {
  const [other, setOther] = useState<CreationKind | null>(null);
  const [find, setFind] = useState('');
  const shown = other ?? kind;
  const some = models.filter((m) => m.kind === shown && `${m.name} ${m.maker}`.toLowerCase().includes(find.trim().toLowerCase()));
  // The one to start with comes first.
  some.sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
  const close = () => { setFind(''); setOther(null); onClose(); };
  return (
    <Sheet title="Models" open={open} onClose={close}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={S.kinds}>
        {KINDS.map((k) => <Chip key={k} icon={ICONS[k]} label={`${NAMES[k]}s`} on={k === shown} onPress={() => setOther(k)} />)}
      </ScrollView>
      <Search value={find} onChange={setFind} hint="Search models" />
      {some.map((m) => (
        <Row key={m.id} title={m.name} note={m.isDefault ? `${m.maker}, a good place to start` : m.maker} on={m.id === chosen} left={<MakerLogo id={m.id} size={26} />}
          right={m.from ? <Text look="note">from {m.from}</Text> : null} onPress={() => { onPick(shown, m.id); close(); }} />
      ))}
      {some.length === 0 ? <Text style={S.none}>{models.length === 0 ? 'The models are still loading.' : 'No model has that name.'}</Text> : null}
      {some.some((m) => m.from) ? <Text look="note" style={S.none}>The number is the lowest price in credits. One credit is one US cent.</Text> : null}
    </Sheet>
  );
}

type PickProps = { name: string; value: string | undefined; offered: string[]; onPick: (value: string | undefined) => void; show?: (value: string) => string };
function Pick({ name, value, offered, onPick, show = (v) => v }: PickProps) {
  const [find, setFind] = useState('');
  if (offered.length === 0) return null;
  const now = value && offered.includes(value) ? value : undefined;
  const long = offered.length > LONG;
  const some = long ? offered.filter((o) => show(o).toLowerCase().includes(find.trim().toLowerCase())) : offered;
  return (
    <View style={S.pick}>
      <Text look="label" style={S.name}>{name}</Text>
      {long ? <Search value={find} onChange={setFind} hint={`Search ${offered.length} choices`} /> : null}
      <View style={S.chips}>
        {find ? null : <Chip label={AUTO} on={now === undefined} onPress={() => onPick(undefined)} />}
        {some.map((o) => <Chip key={o} label={show(o)} on={o === now} onPress={() => onPick(o)} />)}
      </View>
    </View>
  );
}

const capital = (v: string) => v.charAt(0).toUpperCase() + v.slice(1);

// Auto leaves the choice to the model.
export function Options({ model, choices, onChange }: { model: StudioModelInfo; choices: Choices; onChange: (change: Partial<Choices>) => void }) {
  return (
    <View style={S.options}>
      {model.kind === 'video' && model.sound ? (
        <View style={S.sound}>
          <Text look="label">With sound</Text>
          <Switch accessibilityLabel="With sound" value={choices.sound} onValueChange={(sound) => onChange({ sound })} trackColor={{ true: C.blue, false: C.lineStrong }} thumbColor={C.white} ios_backgroundColor={C.lineStrong} />
        </View>
      ) : null}
      <Pick name="Shape" value={choices.aspect} offered={model.aspects} onPick={(aspect) => onChange({ aspect })} />
      <Pick name="Size" value={choices.resolution} offered={model.resolutions} onPick={(resolution) => onChange({ resolution })} />
      <Pick name="Quality" value={choices.quality} offered={model.qualities} onPick={(quality) => onChange({ quality })} show={capital} />
      <Pick name="Length" value={choices.seconds?.toString()} offered={model.seconds.map(String)} onPick={(s) => onChange({ seconds: s ? Number(s) : undefined })} show={(s) => `${s} sec`} />
      <Pick name="Voice" value={choices.voice} offered={model.voices} onPick={(voice) => onChange({ voice })} show={capital} />
    </View>
  );
}

const S = StyleSheet.create({
  kinds: { gap: 8, paddingHorizontal: SIDE, paddingTop: 14 },
  search: { margin: SIDE, marginVertical: 14, minHeight: 48, paddingHorizontal: 14, borderWidth: 1, borderColor: C.lineStrong, borderRadius: ROUND, backgroundColor: C.white, fontFamily: F.body, fontSize: 16, color: C.ink },
  none: { paddingHorizontal: SIDE, paddingTop: 14 },
  options: { gap: 26, paddingTop: 20 },
  pick: { gap: 10 },
  name: { paddingHorizontal: SIDE },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: SIDE },
  sound: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: SIDE },
});
