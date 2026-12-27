export type DemoConversation = {
  id?: string;
  name: string;
  subject: string;
  message: string;
};

type Sample = {
  conversations: DemoConversation[];
};

export const operationSamples: Record<string, Sample> = {
  "styled-by-amac": {
    conversations: [
      {
        name: "Ana Reyes",
        subject: "Garden wedding",
        message:
          "Could you share more details about your Garden Reception package?",
      },
      {
        name: "Mia Santos",
        subject: "Birthday celebration",
        message: "We are looking for an intimate setup for 50 guests.",
      },
    ],
  },
  "luna-events": {
    conversations: [
      {
        name: "Ana Reyes",
        subject: "Evening reception",
        message: "Is the Coastal Weekend package suitable for 30 guests?",
      },
      {
        name: "Paolo Cruz",
        subject: "Company celebration",
        message: "Can you tell me more about lighting for our party?",
      },
    ],
  },
};

export const emptyOperationSample: Sample = {
  conversations: [],
};
