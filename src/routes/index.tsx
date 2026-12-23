import { createFileRoute } from "@tanstack/react-router";
import { LoginGate } from "@/components/auth/login-gate";
import { CommandCenter } from "@/components/desk/command-center";

export const Route = createFileRoute("/")({ component: Home });

function Home() {
  return (
    <LoginGate>
      <CommandCenter />
    </LoginGate>
  );
}
