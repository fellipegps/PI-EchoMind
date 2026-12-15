import Image from "next/image";
import styles from "./echomind-mark.module.css";

export function EchoMindMark() {
  return (
    <Image className={styles.symbol} src="/brand/echomind-symbol.png" width={38} height={38} alt="" />
  );
}
