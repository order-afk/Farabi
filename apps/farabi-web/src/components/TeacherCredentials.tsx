import type { TeacherCredentialsResponse } from "@farabi/shared";
import { OneTimeCredentials } from "./OneTimeCredentials";

interface TeacherCredentialsProps {
  issued: TeacherCredentialsResponse;
  onClose: () => void;
}

export function TeacherCredentials({ issued, onClose }: TeacherCredentialsProps) {
  return (
    <>
      <p
        className="rounded border p-2.5 text-xs font-medium"
        style={{
          backgroundColor: "var(--warning-bg, #fef9c3)",
          borderColor: "var(--warning-border, #ca8a04)",
          color: "var(--warning-fg, #854d0e)",
        }}
      >
        Bu geçici parola yalnızca bir kez gösterilir. Bilgileri öğretmene
        iletmeden pencereyi kapatmayın. Öğretmen bu parolayla girince kendi
        parolasını belirler.
      </p>
      <OneTimeCredentials
        schoolCode={issued.schoolCode}
        username={issued.teacher.username}
        temporaryPassword={issued.temporaryPassword}
        onClose={onClose}
      />
    </>
  );
}
