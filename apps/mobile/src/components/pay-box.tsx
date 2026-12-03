import { ActivityIndicator, Text, View } from "react-native";
import { formatNaira } from "@/lib/format";
import { useQuery } from "@/lib/use-query";
import { Button, Divider } from "@/components/ui";
import { color, font, tnum } from "@/theme";

export type PayMethod = "paystack" | "office_cash" | "bank_transfer";

type Bank = { account_number: string; account_name: string; bank_name: string };

function Steps({ steps }: { steps: string[] }) {
  return (
    <View style={{ gap: 8 }}>
      {steps.map((s, i) => (
        <View key={s} style={{ flexDirection: "row", gap: 10, alignItems: "flex-start" }}>
          <View
            style={{
              width: 22,
              height: 22,
              borderRadius: 11,
              backgroundColor: color.cream2,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text style={{ fontFamily: font.bold, fontSize: 12, color: color.navy }}>{i + 1}</Text>
          </View>
          <Text style={{ flex: 1, fontFamily: font.body, fontSize: 14.5, lineHeight: 20, color: color.navy }}>{s}</Text>
        </View>
      ))}
    </View>
  );
}

function BankCard({ amountKobo, orderNo }: { amountKobo: number; orderNo: string }) {
  const bank = useQuery<Bank>("payments/bank-details");
  const row = (label: string, value: string, big?: boolean) => (
    <View style={{ gap: 2 }}>
      <Text style={{ fontFamily: font.semi, fontSize: 12.5, color: color.muted }}>{label}</Text>
      <Text
        selectable
        style={[
          { fontFamily: big ? font.display : font.bold, fontSize: big ? 26 : 16, color: color.navy, letterSpacing: big ? 0.5 : 0 },
          tnum,
        ]}
      >
        {value}
      </Text>
    </View>
  );
  if (bank.loading && !bank.data) return <ActivityIndicator color={color.brand} />;
  if (!bank.data) {
    return (
      <Text style={{ fontFamily: font.body, fontSize: 14, color: color.muted }}>
        Could not load the bank details. Check your connection and reopen this order.
      </Text>
    );
  }
  return (
    <View style={{ backgroundColor: color.cream2, borderRadius: 16, padding: 16, gap: 12 }}>
      {row("Amount to transfer", formatNaira(amountKobo))}
      <Divider />
      {row("Account number", bank.data.account_number, true)}
      {row("Bank", bank.data.bank_name)}
      {row("Account name", bank.data.account_name)}
      {row("Narration / reference", orderNo)}
    </View>
  );
}

/** The "payment needed" panel on an unpaid order: what is owed, how to pay, and how to check a payment that has already been made. */
export function PayBox({
  orderNo,
  totalKobo,
  method,
  busy,
  checking,
  onPay,
  onCheck,
  onSwitch,
}: {
  orderNo: string;
  totalKobo: number;
  method: PayMethod;
  busy: string | null;
  checking: boolean;
  onPay: () => void;
  onCheck: () => void;
  onSwitch: (m: PayMethod) => void;
}) {
  const title =
    method === "paystack"
      ? "Complete your payment"
      : method === "bank_transfer"
        ? "Pay by bank transfer"
        : "Pay cash at the office";
  const others = (["paystack", "bank_transfer", "office_cash"] as PayMethod[]).filter((m) => m !== method);
  const switchLabel: Record<PayMethod, string> = {
    paystack: "Pay online with card instead",
    bank_transfer: "Pay by bank transfer instead",
    office_cash: "Pay cash at the office instead",
  };

  return (
    <View style={{ backgroundColor: "#fff", borderRadius: 20, borderWidth: 1, borderColor: color.line, padding: 18, gap: 14 }}>
      <View style={{ flex: 1 }}>
        <Text style={{ fontFamily: font.bold, fontSize: 17, color: color.navy, marginBottom: 2 }}>{title}</Text>
        <Text style={{ fontFamily: font.body, fontSize: 13.5, color: color.muted }}>
          {orderNo} is not confirmed until it is paid.
        </Text>
      </View>

      {checking ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: color.brandSoft, borderRadius: 14, padding: 12 }}>
          <ActivityIndicator color={color.brand} />
          <Text style={{ flex: 1, fontFamily: font.semi, fontSize: 14, color: color.brandDark }}>
            Checking your payment status. This takes a few seconds.
          </Text>
        </View>
      ) : null}

      {method === "paystack" ? (
        <>
          <Button
            title={`Pay ${formatNaira(totalKobo)}`}
            variant="accent"
            onPress={onPay}
            busy={busy === "pay"}
            disabled={busy !== null && busy !== "pay"}
          />
          <Divider />
          <Button
            title="I have paid, check now"
            variant="secondary"
            icon="refresh-cw"
            onPress={onCheck}
            busy={busy === "check"}
            disabled={busy !== null && busy !== "check"}
          />
        </>
      ) : method === "bank_transfer" ? (
        <>
          <BankCard amountKobo={totalKobo} orderNo={orderNo} />
          <Steps
            steps={[
              "Transfer the exact amount to the account above and use the order number as the narration.",
              "Our team confirms the money in the bakery account.",
              "You get a notification, then your order goes ahead.",
            ]}
          />
        </>
      ) : (
        <Steps
          steps={[
            "Bring the exact amount to the bakery office.",
            "Our team records it and marks your order paid.",
            "You get a notification, then your order goes ahead.",
          ]}
        />
      )}

      <Divider />
      {others.map((m) => (
        <Button
          key={m}
          title={switchLabel[m]}
          variant="ghost"
          onPress={() => onSwitch(m)}
          busy={busy === "switch"}
          disabled={busy !== null && busy !== "switch"}
        />
      ))}
    </View>
  );
}
