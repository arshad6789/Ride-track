"use client";
import { AVATARS, resizeImage, type Profile } from "@/lib/profile";
import { Avatar, Field, inputCls } from "./ui";

export default function ProfileEditor({ value, onChange }: { value: Profile; onChange: (p: Profile) => void }) {
  return (
    <div className="space-y-4">
      <Field label="Rider name">
        <input
          className={inputCls}
          maxLength={40}
          value={value.name}
          placeholder="e.g. Arun"
          onChange={(e) => onChange({ ...value, name: e.target.value })}
        />
      </Field>
      <Field label="Avatar">
        <div className="flex items-center gap-3 mb-2">
          <Avatar value={value.avatar} color="#1a73e8" size={52} />
          <label className="h-10 px-3 rounded-xl bg-white/5 border border-line text-xs font-hud grid place-items-center cursor-pointer">
            UPLOAD PHOTO
            <input
              type="file"
              accept="image/*"
              className="hidden"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (f) onChange({ ...value, avatar: await resizeImage(f) });
              }}
            />
          </label>
        </div>
        <div className="grid grid-cols-6 gap-2">
          {AVATARS.map((a) => (
            <button
              key={a}
              type="button"
              onClick={() => onChange({ ...value, avatar: a })}
              className={`h-11 rounded-xl text-xl border ${value.avatar === a ? "border-neon bg-neon/10" : "border-line bg-bg"}`}
            >
              {a}
            </button>
          ))}
        </div>
      </Field>
    </div>
  );
}
