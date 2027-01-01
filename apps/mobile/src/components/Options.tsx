import type { CreationKind, StudioModelInfo } from '@libertino/contracts';
import { useState } from 'react';
import { Pressable, StyleSheet, Switch, TextInput, View } from 'react-native';
import type { Choices } from '@/lib/form';
import { C, F, ROUND, SIDE } from '@/lib/theme';
import { MANY } from '@/lib/words';
import { Row, Sheet } from './Sheet';
import { MakerLogo, Pixel, Text } from './ui';

const AUTO = 'Auto';
// A search box helps once a list is longer than a screen or so.
const LONG = 12;

function Search({ value, onChange, hint }: { value: string; onChange: (v: string) => void; hint: string }) {
  return <TextInput value={value} onChangeText={onChange} placeholder={hint} accessibilityLabel={hint} placeholderTextColor={C.inkMuted} autoCorrect={false} style={S.search} />;
}

export function ModelPicker({ kind, models, model, onPick }: { kind: CreationKind; models: StudioModelInfo[]; model: StudioModelInfo | null; onPick: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [find, setFind] = useState('');
  const some = models.filter((m) => m.kind === kind && `${m.name} ${m.maker}`.toLowerCase().includes(find.trim().toLowerCase()));
  // The one to start with comes first.
  some.sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
  const close = () => { setOpen(false); setFind(''); };
  return (
    <>
      <Pressable accessibilityRole="button" accessibilityLabel={`Model: ${model?.name ?? 'loading'}`} onPress={() => setOpen(true)} style={({ pressed }) => [S.model, pressed && { backgroundColor: C.sand }]}>
        {model ? <MakerLogo id={model.id} size={26} /> : null}
        <View style={{ flex: 1 }}><Text look="label">{model?.name ?? 'Loading models…'}</Text>{model ? <Text look="note">{model.maker}</Text> : null}</View>
        <Pixel name="down" size={14} />
      </Pressable>
      <Sheet title={`Models for ${MANY[kind]}`} open={open} onClose={close}>
        <Search value={find} onChange={setFind} hint="Search models" />
        {some.map((m) => (
          <Row key={m.id} title={m.name} note={m.isDefault ? `${m.maker}, a good place to start` : m.maker} on={m.id === model?.id} left={<MakerLogo id={m.id} size={26} />}
            right={m.from ? <Text look="note">from {m.from}</Text> : null} onPress={() => { onPick(m.id); close(); }} />
        ))}
        {some.length === 0 ? <Text style={S.none}>No model has that name.</Text> : null}
      </Sheet>
    </>
  );
}

type PickProps = { name: string; value: string | undefined; offered: string[]; onPick: (value: string | undefined) => void; show?: (value: string) => string };
function Pick({ name, value, offered, onPick, show = (v) => v }: PickProps) {
  const [open, setOpen] = useState(false);
  const [find, setFind] = useState('');
  if (offered.length === 0) return null;
  const close = () => { setOpen(false); setFind(''); };
  const now = value && offered.includes(value) ? show(value) : AUTO;
  return (
    <>
      <Pressable accessibilityRole="button" accessibilityLabel={`${name}: ${now}`} onPress={() => setOpen(true)} style={({ pressed }) => [S.pick, pressed && { backgroundColor: C.sand }]}>
        <Text look="note">{name}</Text>
        <View style={S.now}><Text look="strong" numberOfLines={1} style={{ flex: 1 }}>{now}</Text><Pixel name="down" size={11} /></View>
      </Pressable>
      <Sheet title={name} open={open} onClose={close}>
        {offered.length > LONG ? <Search value={find} onChange={setFind} hint="Search" /> : null}
        {find ? null : <Row title={AUTO} note="Let the model choose" on={now === AUTO} onPress={() => { onPick(undefined); close(); }} />}
        {offered.filter((o) => show(o).toLowerCase().includes(find.trim().toLowerCase())).map((o) => <Row key={o} title={show(o)} on={o === value} onPress={() => { onPick(o); close(); }} />)}
      </Sheet>
    </>
  );
}

const capital = (v: string) => v.charAt(0).toUpperCase() + v.slice(1);

export function Options({ model, choices, onChange }: { model: StudioModelInfo; choices: Choices; onChange: (change: Partial<Choices>) => void }) {
  const hasPicks = [model.aspects, model.resolutions, model.qualities, model.seconds, model.voices].some((offered) => offered.length > 0);
  return (
    <>
      {hasPicks ? <View style={S.picks}>
        <Pick name="Shape" value={choices.aspect} offered={model.aspects} onPick={(aspect) => onChange({ aspect })} />
        <Pick name="Size" value={choices.resolution} offered={model.resolutions} onPick={(resolution) => onChange({ resolution })} />
        <Pick name="Quality" value={choices.quality} offered={model.qualities} onPick={(quality) => onChange({ quality })} show={capital} />
        <Pick name="Length" value={choices.seconds?.toString()} offered={model.seconds.map(String)} onPick={(s) => onChange({ seconds: s ? Number(s) : undefined })} show={(s) => `${s} sec`} />
        <Pick name="Voice" value={choices.voice} offered={model.voices} onPick={(voice) => onChange({ voice })} show={capital} />
      </View> : null}
      {model.kind === 'video' && model.sound ? (
        <View style={S.sound}>
          <Text look="strong">With sound</Text>
          <Switch accessibilityLabel="With sound" value={choices.sound} onValueChange={(sound) => onChange({ sound })} trackColor={{ true: C.blue, false: C.lineStrong }} thumbColor={C.white} ios_backgroundColor={C.lineStrong} />
        </View>
      ) : null}
    </>
  );
}

const S = StyleSheet.create({
  model: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, paddingHorizontal: 14, paddingVertical: 8, borderWidth: 1, borderColor: C.lineStrong, borderRadius: ROUND },
  search: { margin: SIDE, minHeight: 48, paddingHorizontal: 14, borderWidth: 1, borderColor: C.lineStrong, borderRadius: ROUND, backgroundColor: C.white, fontFamily: F.body, fontSize: 16, color: C.ink },
  none: { paddingHorizontal: SIDE },
  picks: { flexDirection: 'row', gap: 8 },
  pick: { flex: 1, minWidth: 0, gap: 1, paddingHorizontal: 12, paddingVertical: 8, borderWidth: 1, borderColor: C.lineStrong, borderRadius: ROUND },
  now: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  sound: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
});
